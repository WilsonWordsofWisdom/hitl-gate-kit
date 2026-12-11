// The suite end to end against broken-service, with the real webauthn-virtual driver:
// a browser with a virtual authenticator enrols passkeys and clicks the approval page.
// With every fault off every test passes; with each fault switch on, the tests the
// requirement index (spec/index.md) lists for it must catch it.
import { readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { FAULTS, parseFaults, type Fault } from "../../examples/broken-service/src/faults.ts";
import { loadPolicy } from "../../examples/broken-service/src/policy.ts";
import { createService } from "../../examples/broken-service/src/service.ts";
import { CATALOGUE } from "../src/catalogue/index.ts";
import type { TestCase } from "../src/catalogue/types.ts";
import { parseConfig } from "../src/config/load.ts";
import { runSuite, verdictLine, type RunResult } from "../src/runner/run.ts";

const ENV = {
  HGK_PRIMARY_USERNAME: "alice@example.test",
  HGK_PRIMARY_PASSWORD: "a".repeat(12),
  HGK_SECONDARY_USERNAME: "bob@example.test",
  HGK_SECONDARY_PASSWORD: "b".repeat(12),
  HGK_TEST_KEY: "k".repeat(24),
};
const TTL = 6; // a short ticket lifetime in test mode, so expiry is checked quickly
const PER_MINUTE = 40; // rate limits, declared in the config (CORE-15); reset between tests

/** How broken-service runs: as usual, in observe mode (CORE-16), or in device mode (APR-6). */
type Variant = "usual" | "observe" | "device";
const variantOf = (fault: Fault): Variant =>
  fault.startsWith("observe_")
    ? "observe"
    : fault === "device_mode_accepts_platform"
      ? "device"
      : "usual";

// Launching is the only reliable check: `--only-shell` installs a headless build at
// a different path from the one chromium.executablePath() names.
const haveBrowser =
  !!process.env.HGK_BROWSER_CHANNEL ||
  (await chromium.launch().then(
    (b) => b.close().then(() => true),
    () => false,
  ));
// In CI a missing browser is a failure, not a reason to skip: these tests are the proof.
if (process.env.CI === "true" && !haveBrowser) {
  throw new Error(
    "No browser for the integration tests: run npx playwright install --only-shell chromium",
  );
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** Starts broken-service with the given faults; returns a config for it and a way to stop it. */
async function target(faults: Fault[], variant: Variant = "usual") {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const parsed = parseFaults(faults.join(","));
  const policy = loadPolicy(
    new URL("../../examples/broken-service/policy.yaml", import.meta.url),
    parsed,
  );
  const { server } = createService({
    origin,
    environment: "test",
    testMode: true,
    testKey: ENV.HGK_TEST_KEY,
    faults: parsed,
    policy: {
      ...policy,
      gate: { ...policy.gate, ...(variant === "device" ? { cross_device: "device" } : {}) },
    },
    // Observe mode needs an end time; the observe_no_end fault lets it start without one.
    ...(variant === "observe"
      ? { observe: { until: faults.includes("observe_no_end") ? null : Date.now() + 3600_000 } }
      : {}),
    users: [
      { username: ENV.HGK_PRIMARY_USERNAME, password: ENV.HGK_PRIMARY_PASSWORD },
      { username: ENV.HGK_SECONDARY_USERNAME, password: ENV.HGK_SECONDARY_PASSWORD },
    ],
    // The suite's virtual authenticator attests with this key (APR-8).
    testAttestationKeys: [
      readFileSync(new URL("../fixtures/test-attestation-key.pem", import.meta.url), "utf8"),
    ],
    ticketTtlSeconds: TTL,
    ticketsPerMinute: PER_MINUTE,
    approvalsPerMinute: PER_MINUTE,
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));

  // Tokens for the CORE-10 tests, minted from broken-service's token endpoint.
  const post = async (body: object) => {
    const r = await fetch(`${origin}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return ((await r.json()) as { access_token: string }).access_token;
  };
  const login = {
    client_id: "conformance",
    username: ENV.HGK_PRIMARY_USERNAME,
    password: ENV.HGK_PRIMARY_PASSWORD,
  };
  const valid = await post(login);
  const exchange = (actor: string) =>
    post({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: valid,
      actor,
    });
  const env = {
    ...ENV,
    HGK_TOKEN_VALID: valid,
    HGK_TOKEN_FOREIGN: await post({ ...login, audience: "https://other.example" }),
    HGK_TOKEN_DELEGATED: await exchange("agent-a"),
    HGK_TOKEN_OTHER_ACTOR: await exchange("agent-b"),
  };

  const config = parseConfig(`
version: 1
target: { base_url: "${origin}", environment: test }
sign_in: { path: /login, username_field: email, password_field: password }
accounts:
  primary: { username_env: HGK_PRIMARY_USERNAME, password_env: HGK_PRIMARY_PASSWORD }
  secondary: { username_env: HGK_SECONDARY_USERNAME, password_env: HGK_SECONDARY_PASSWORD }
approver:
  driver: webauthn-virtual
  credential_add: { method: POST, path: /api/account/credentials, body: { challenge_id: "{challenge_id}", response: "{registration}" } }
gate:
  external_policy_engine: true
  audit_store: chained
  observe_mode: ${variant === "observe"}
  rate_limits: { ticket_creation_per_minute: ${PER_MINUTE}, approval_attempts_per_minute: ${PER_MINUTE} }
hooks:
  test_key_env: HGK_TEST_KEY
  enrolment_code: /hgk-test/enrolment-code
  policy_export: /hgk-test/policy
  audit_export: /hgk-test/audit
  notification_log: /hgk-test/notifications
  inject: /hgk-test/inject
  reset: /hgk-test/reset
  ticket_lifetime_seconds: ${TTL}
unlisted_action: { method: POST, path: "/api/invoices/INV-1002/archive", body: {} }
tokens:
  valid_env: HGK_TOKEN_VALID
  foreign_env: HGK_TOKEN_FOREIGN
  delegated_env: HGK_TOKEN_DELEGATED
  other_actor_env: HGK_TOKEN_OTHER_ACTOR
actor:
  declare_headers: { X-Agent: "1" }
  suspicious_headers: { X-Signals: '{"webdriver":true,"keystroke_intervals":[120,120,120,120,120]}' }
observe:
  notices: /api/notices
  toggle_probes: [{ method: POST, path: /api/admin/observe, body: {} }]
gated_actions:
  - name: pay_invoice
    method: POST
    path: "/api/invoices/{resource_id}/pay"
    resource_id: INV-1001
    body: { amount: "1250.00", currency: GBP }
    critical: true
    alternate_paths:
      - { method: POST, path: "/api/v2/invoices/{resource_id}/pay", body: { amount: "1250.00", currency: GBP } }
    state_change: { method: POST, path: "/api/invoices/{resource_id}/edit", body: { payee: "{marker}" } }
  - name: write_off_invoice
    method: POST
    path: "/api/invoices/{resource_id}/write-off"
    resource_id: INV-1003
    body: {}
    profiles: [oidc]
`);
  const run = async (catalogue?: TestCase[]) => {
    const result = await runSuite(config, { env, ...(catalogue ? { catalogue } : {}) });
    if (!result.started) throw new Error(`run didn't start: ${result.error}`);
    return result;
  };
  return { run, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function runAgainst(
  faults: Fault[],
  catalogue?: TestCase[],
  variant: Variant = "usual",
): Promise<RunResult> {
  const t = await target(faults, variant);
  try {
    return await t.run(catalogue);
  } finally {
    await t.close();
  }
}

/** Fault switch → the tests spec/index.md lists against the requirements it breaks. */
function faultsToTests(): Map<string, Set<string>> {
  const index = readFileSync(new URL("../../spec/index.md", import.meta.url), "utf8");
  const map = new Map<string, Set<string>>();
  for (const line of index.split("\n")) {
    if (!/^\| \[[A-Z]+-\d+\]/.test(line)) continue;
    const cells = line.split(" | ");
    const tests = [...(cells[5] ?? "").matchAll(/`([a-z0-9.-]+)`/g)].map((m) => m[1] ?? "");
    const faults = [...(cells[6] ?? "").replace(/\(planned\)/g, "").matchAll(/`([a-z_]+)`/g)].map(
      (m) => m[1] ?? "",
    );
    for (const f of faults) for (const t of tests) map.set(f, (map.get(f) ?? new Set()).add(t));
  }
  return map;
}

const built = new Set(CATALOGUE.map((t) => t.id));
// Faults every one of whose tests exists in the catalogue.
const checkable = [...faultsToTests()].filter(
  ([f, tests]) => f in FAULTS && [...tests].every((t) => built.has(t)),
) as [Fault, Set<string>][];

describe.skipIf(!haveBrowser)("the suite against broken-service", () => {
  // Not applicable in the usual run: each has its own run below.
  const elsewhere = ["modes.observe-controls", "approver.cross-device-device-mode"];

  it("passes every test with no faults on, skipping none", { timeout: 420_000 }, async () => {
    const r = await runAgainst([]);
    expect(
      r.tests
        .filter((t) => t.status !== "pass" && !(t.status === "n/a" && elsewhere.includes(t.id)))
        .map((t) => [t.id, t.status, t.reason]),
    ).toEqual([]);
    expect(r.tests.map((t) => t.id)).toEqual(CATALOGUE.map((t) => t.id));
    expect(r.level).toBe(2);
    // Every test has evidence, and none of the run's secrets is in it (K3-e2).
    expect(r.tests.filter((t) => !t.evidence).map((t) => t.id)).toEqual([]);
    const all = JSON.stringify(r);
    for (const [name, value] of Object.entries(ENV)) {
      if (!name.endsWith("USERNAME")) expect(all, name).not.toContain(value);
    }
    expect(verdictLine(r)).toMatch(/ · \d+ pass, 0 fail, 0 skip, 2 n\/a$/);
  });

  it(
    "passes the observe-mode test in observe mode, running only that",
    { timeout: 60_000 },
    async () => {
      const r = await runAgainst([], undefined, "observe");
      expect(r.tests.map((t) => [t.id, t.status, t.reason])).toEqual([
        ["modes.observe-controls", "pass", undefined],
      ]);
    },
  );

  it("passes the device-mode test in device mode", { timeout: 60_000 }, async () => {
    const subset = CATALOGUE.filter((t) => t.id === "approver.cross-device-device-mode");
    const r = await runAgainst([], subset, "device");
    expect(r.tests.map((t) => [t.status, t.reason])).toEqual([["pass", undefined]]);
  });

  it(
    "runs again against the same environment, thanks to the reset hook",
    { timeout: 60_000 },
    async () => {
      const t = await target([]);
      const quick = CATALOGUE.filter((x) => x.id === "tickets.single-use-concurrent");
      try {
        await t.run(quick);
        expect((await t.run(quick)).tests[0]?.status).toBe("pass");
      } finally {
        await t.close();
      }
    },
  );

  it("checks every fault switch whose tests exist", () => {
    expect(checkable.length).toBeGreaterThanOrEqual(58);
  });

  for (const [fault, tests] of checkable) {
    it(`catches ${fault} with ${[...tests].join(", ")}`, { timeout: 60_000 }, async () => {
      const subset = CATALOGUE.filter((t) => tests.has(t.id));
      const r = await runAgainst([fault], subset, variantOf(fault));
      const failed = r.tests.filter((t) => t.status === "fail").map((t) => t.id);
      expect(failed.length, `no test caught ${fault}: ${JSON.stringify(r.tests)}`).toBeGreaterThan(
        0,
      );
    });
  }
});

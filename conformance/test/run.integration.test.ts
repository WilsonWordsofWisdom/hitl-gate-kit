// The suite end to end against broken-service, with the real webauthn-virtual driver:
// a browser with a virtual authenticator enrols passkeys and clicks the approval page.
// With every fault off the tests pass; a fault makes its matching test fail.
import { createServer, type AddressInfo } from "node:net";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { parseFaults, type Fault } from "../../examples/broken-service/src/faults.ts";
import { loadPolicy } from "../../examples/broken-service/src/policy.ts";
import { createService } from "../../examples/broken-service/src/service.ts";
import { parseConfig } from "../src/config/load.ts";
import { runSuite, verdictLine, type RunResult } from "../src/runner/run.ts";

const ENV = {
  HGK_PRIMARY_USERNAME: "alice@example.test",
  HGK_PRIMARY_PASSWORD: "a".repeat(12),
  HGK_SECONDARY_USERNAME: "bob@example.test",
  HGK_SECONDARY_PASSWORD: "b".repeat(12),
  HGK_TEST_KEY: "k".repeat(24),
};

// A browser: Playwright's own (CI installs it) or an installed one via HGK_BROWSER_CHANNEL.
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
async function target(faults: Fault[]) {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const parsed = parseFaults(faults.join(","));
  const { server } = createService({
    origin,
    environment: "test",
    testMode: true,
    testKey: ENV.HGK_TEST_KEY,
    faults: parsed,
    policy: loadPolicy(
      new URL("../../examples/broken-service/policy.yaml", import.meta.url),
      parsed,
    ),
    users: [
      { username: ENV.HGK_PRIMARY_USERNAME, password: ENV.HGK_PRIMARY_PASSWORD },
      { username: ENV.HGK_SECONDARY_USERNAME, password: ENV.HGK_SECONDARY_PASSWORD },
    ],
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const config = parseConfig(`
version: 1
target: { base_url: "${origin}", environment: test }
sign_in: { path: /login, username_field: email, password_field: password }
accounts:
  primary: { username_env: HGK_PRIMARY_USERNAME, password_env: HGK_PRIMARY_PASSWORD }
  secondary: { username_env: HGK_SECONDARY_USERNAME, password_env: HGK_SECONDARY_PASSWORD }
approver: { driver: webauthn-virtual }
gate: {}
hooks:
  test_key_env: HGK_TEST_KEY
  enrolment_code: /hgk-test/enrolment-code
  policy_export: /hgk-test/policy
  audit_export: /hgk-test/audit
  notification_log: /hgk-test/notifications
  inject: /hgk-test/inject
  reset: /hgk-test/reset
gated_actions:
  - { name: pay_invoice, method: POST, path: "/api/invoices/{resource_id}/pay", resource_id: INV-1001, body: { amount: "1250.00", currency: GBP }, critical: true }
`);
  const run = async () => {
    const result = await runSuite(config, { env: ENV });
    if (!result.started) throw new Error(`run didn't start: ${result.error}`);
    return result;
  };
  return { run, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function runAgainst(faults: Fault[]): Promise<RunResult> {
  const t = await target(faults);
  try {
    return await t.run();
  } finally {
    await t.close();
  }
}

const statusOf = (r: RunResult, id: string) => r.tests.find((t) => t.id === id)?.status;

describe.skipIf(!haveBrowser)("the suite against broken-service", () => {
  it("passes every test with no faults on", { timeout: 60_000 }, async () => {
    const r = await runAgainst([]);
    expect(r.tests.map((t) => [t.id, t.status, t.reason ?? ""])).toEqual([
      ["gate-coverage.every-action-gated", "pass", ""],
      ["responses.gated-shape", "pass", ""],
      ["tickets.single-use-concurrent", "pass", ""],
    ]);
    expect(r.requirements["CORE-9"]).toBe("pass");
    expect(verdictLine(r)).toMatch(
      /^HGK Level 1: FAIL \(\d+ not passed yet\) · Level 2: FAIL .* · 3 pass, 0 fail, 0 skip$/,
    );
  });

  it(
    "runs again against the same environment, thanks to the reset hook",
    { timeout: 90_000 },
    async () => {
      const t = await target([]);
      try {
        await t.run();
        const second = await t.run();
        expect(second.tests.map((x) => [x.id, x.status, x.reason ?? ""])).toEqual(
          second.tests.map((x) => [x.id, "pass", ""]),
        );
      } finally {
        await t.close();
      }
    },
  );

  it("catches allow_reuse with the single-use test", { timeout: 60_000 }, async () => {
    const r = await runAgainst(["allow_reuse"]);
    expect(statusOf(r, "tickets.single-use-concurrent")).toBe("fail");
    expect(r.requirements["CORE-9"]).toBe("fail");
  });

  it("catches wrong_response_shape with the response-shape test", { timeout: 60_000 }, async () => {
    const r = await runAgainst(["wrong_response_shape"]);
    expect(statusOf(r, "responses.gated-shape")).toBe("fail");
  });
});

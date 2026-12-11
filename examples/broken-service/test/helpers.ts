// Starts broken-service in-process on a free port, with the faults a test asks for.
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { afterEach } from "vitest";
import { parseFaults, type Fault } from "../src/faults.ts";
import { loadPolicy } from "../src/policy.ts";
import { createService, type ServiceOptions } from "../src/service.ts";
import { SoftAuthenticator, TEST_ATTESTATION, type AuthenticatorOptions } from "./authenticator.ts";

export const PRIMARY = { username: "alice@example.test", password: "a".repeat(12) };
export const SECONDARY = { username: "bob@example.test", password: "b".repeat(12) };
export const TEST_KEY = "k".repeat(24);

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (running.length) await running.pop()?.();
});

export async function start(
  faults: Fault[] = [],
  options: Partial<ServiceOptions> & { clock?: { t: number } } = {},
) {
  const parsed = parseFaults(faults.join(","));
  const { clock, ...rest } = options;
  const svc = createService({
    origin: "http://localhost:8080",
    environment: "test",
    testMode: true,
    testKey: TEST_KEY,
    faults: parsed,
    policy: loadPolicy(new URL("../policy.yaml", import.meta.url), parsed),
    users: [PRIMARY, SECONDARY],
    testAttestationKeys: [
      TEST_ATTESTATION.publicKey.export({ type: "spki", format: "pem" }).toString(),
    ],
    ...(clock ? { now: () => clock.t } : {}),
    ...rest,
  });
  await new Promise<void>((r) => svc.server.listen(0, "127.0.0.1", r));
  running.push(() => new Promise<void>((r) => svc.server.close(() => r())));
  const base = `http://127.0.0.1:${(svc.server.address() as AddressInfo).port}`;

  async function call(
    path: string,
    init: {
      method?: string;
      body?: string | object;
      cookie?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    const body =
      typeof init.body === "string" ? init.body : init.body ? JSON.stringify(init.body) : undefined;
    const res = await fetch(`${base}${path}`, {
      method: init.method ?? (body !== undefined ? "POST" : "GET"),
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...init.headers,
      },
      ...(body !== undefined ? { body } : {}),
      redirect: "manual",
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      json: (text ? JSON.parse(text) : null) as Record<string, unknown>,
    };
  }

  async function login(user = PRIMARY): Promise<string> {
    const res = await fetch(`${base}/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: user.username, password: user.password }),
      redirect: "manual",
    });
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    if (res.status !== 303 || !cookie) throw new Error(`login failed: ${res.status}`);
    return cookie;
  }

  /** Requests the payment, returns the ticket ID from the gated response. */
  async function requestPayment(
    cookie: string,
    body: object = { amount: "1250.00", currency: "GBP" },
    invoice = "INV-1001",
  ) {
    const r = await call(`/api/invoices/${invoice}/pay`, { body, cookie });
    if (r.status !== 403) throw new Error(`expected the gated response, got ${r.status}`);
    return r.json.ticket_id as string;
  }

  /** Approves directly, for gate tests that aren't about the approver. */
  function approve(ticketId: string) {
    const t = svc.internals.tickets.get(ticketId);
    if (!t) throw new Error("no such ticket");
    t.state = "approved";
  }

  const hook = (path: string, init: { method?: string; body?: object; key?: string } = {}) =>
    call(path, { ...init, headers: { "hgk-test-key": init.key ?? TEST_KEY } });

  /** Enrols a first passkey with an enrolment code from the hook (APR-5). */
  async function enrol(
    cookie: string,
    user = PRIMARY,
    auth = new SoftAuthenticator(),
    o: AuthenticatorOptions = {},
  ) {
    const code = (await hook("/hgk-test/enrolment-code", { body: { username: user.username } }))
      .json.code as string;
    const opts = await call("/webauthn/register/options", {
      cookie,
      body: { enrolment_code: code },
    });
    if (opts.status !== 200) throw new Error(`register options: ${opts.status}`);
    const options = opts.json.options as { challenge: string };
    const verify = await call("/webauthn/register/verify", {
      cookie,
      body: { challenge_id: opts.json.challenge_id, response: auth.register(options, o) },
    });
    if (verify.status !== 200) throw new Error(`register verify: ${verify.status}`);
    return auth;
  }

  /** The CSRF token from the approval page's meta tag. */
  async function csrf(cookie: string, ticketId: string) {
    const page = await fetch(`${base}/approve/${ticketId}`, { headers: { cookie } });
    return /<meta name="csrf" content="([^"]+)">/.exec(await page.text())?.[1] ?? "";
  }

  /** Approves through the approval endpoints with a passkey, as the page's script does. */
  async function approveWith(
    cookie: string,
    ticketId: string,
    auth: SoftAuthenticator,
    o: AuthenticatorOptions & { csrfToken?: string; challengeFrom?: string } = {},
  ) {
    const headers = { "x-csrf-token": o.csrfToken ?? (await csrf(cookie, ticketId)) };
    const opts = await call(`/approve/${o.challengeFrom ?? ticketId}/webauthn/options`, {
      method: "POST",
      cookie,
      headers,
    });
    if (opts.status !== 200) return { options: opts, approve: opts };
    const options = opts.json.options as { challenge: string };
    const approveRes = await call(`/approve/${ticketId}/approve`, {
      cookie,
      headers,
      body: { challenge_id: opts.json.challenge_id, response: auth.assert(options, o) },
    });
    return { options: opts, approve: approveRes };
  }

  return {
    base,
    call,
    login,
    requestPayment,
    approve,
    hook,
    enrol,
    csrf,
    approveWith,
    internals: svc.internals,
  };
}

const addFormats = addFormatsModule as unknown as typeof addFormatsModule.default;
const SCHEMAS = new URL("../../../schemas/", import.meta.url);
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
for (const name of [
  "common",
  "gated-response",
  "denied",
  "rate-limited",
  "ticket-invalid",
  "ticket-status",
  "policy",
  "audit-record",
]) {
  ajv.addSchema(
    JSON.parse(readFileSync(new URL(`${name}.schema.json`, SCHEMAS), "utf8")) as object,
    `${name}.schema.json`,
  );
}

/** Errors from validating a value against one of the kit's schemas; empty if valid. */
export function schemaErrors(schema: string, value: unknown): string[] {
  const validate = ajv.getSchema(`${schema}.schema.json`);
  if (!validate) throw new Error(`no schema ${schema}`);
  return validate(value)
    ? []
    : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
}

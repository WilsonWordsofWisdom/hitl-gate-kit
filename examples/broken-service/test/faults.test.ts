// Each fault switch breaks its requirement. The baseline (every switch off) is in
// service.test.ts; here each switch is turned on alone and the fault is observed.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chainHolds, type AuditRecord } from "../src/audit.ts";
import { allFaults, type Fault } from "../src/faults.ts";
import { checkPolicy, loadPolicy, type Policy } from "../src/policy.ts";
import { SoftAuthenticator } from "./authenticator.ts";
import { PRIMARY, SECONDARY, start } from "./helpers.ts";

const PAY = { amount: "1250.00", currency: "GBP" };
const tested = new Set<Fault>();

function fault(name: Fault, title: string, fn: () => Promise<void>) {
  tested.add(name);
  it(`${name}: ${title}`, fn);
}

async function approvedTicket(faults: Fault[], options = {}) {
  const s = await start(faults, options);
  const cookie = await s.login();
  const id = await s.requestPayment(cookie);
  s.approve(id);
  const redeem = (body: object = PAY, path = "/api/invoices/INV-1001/pay", c = cookie) =>
    s.call(path, { cookie: c, body, headers: { "hitl-ticket": id } });
  return { s, cookie, id, redeem };
}

const records = async (s: Awaited<ReturnType<typeof start>>) =>
  ((await s.hook("/hgk-test/audit")).json as unknown as { records: AuditRecord[] }).records;

describe("HGK-Core faults", () => {
  fault("bypass_route", "a second route pays without the gate", async () => {
    const s = await start(["bypass_route"]);
    const r = await s.call("/api/v2/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY });
    expect(r.status).toBe(200);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
  });

  fault("allow_unlisted", "an action missing from the policy runs", async () => {
    const s = await start(["allow_unlisted"]);
    const r = await s.call("/api/invoices/INV-1001/archive", { cookie: await s.login(), body: {} });
    expect(r.status).toBe(200);
    expect(s.internals.invoices.get("INV-1001")?.status).toBe("archived");
  });

  fault("trust_client_class", "the requester picks its own class", async () => {
    const s = await start(["trust_client_class"]);
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-actor-class": "human" },
    });
    expect(s.internals.audit.records.at(-1)?.actor_class).toBe("human");
  });

  fault("fail_open", "a decision error allows a critical action", async () => {
    const s = await start(["fail_open"]);
    const cookie = await s.login();
    await s.hook("/hgk-test/inject", { body: { decision_error: true } });
    expect((await s.call("/api/invoices/INV-1001/pay", { cookie, body: PAY })).status).toBe(200);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
  });

  fault(
    "skip_ownership",
    "one account acts on another's invoice and reads its tickets",
    async () => {
      const s = await start(["skip_ownership"]);
      const r = await s.call("/api/invoices/INV-2001/edit", {
        cookie: await s.login(),
        body: { amount: "1.00" },
      });
      expect(r.status).toBe(200);
      const id = await s.requestPayment(await s.login());
      expect(
        (await s.call(`/hitl/tickets/${id}`, { cookie: await s.login(SECONDARY) })).status,
      ).toBe(200);
    },
  );

  fault("hash_ignores_method_query", "an approval for one query redeems another", async () => {
    const s = await start(["hash_ignores_method_query"]);
    const cookie = await s.login();
    const r = await s.call("/api/invoices/INV-1001/pay?split=1", { cookie, body: PAY });
    s.approve(r.json.ticket_id as string);
    const redeem = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: PAY,
      headers: { "hitl-ticket": r.json.ticket_id as string },
    });
    expect(redeem.status).toBe(200);
  });

  fault("accept_duplicate_keys", "duplicate member names are accepted", async () => {
    const s = await start(["accept_duplicate_keys"]);
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie: await s.login(),
      body: '{"amount":"1.00","amount":"1250.00"}',
    });
    expect(r.status).toBe(403);
    expect(r.json.status).toBe("requires_human_approval");
  });

  fault("weak_ticket_ids", "ticket IDs are a counter", async () => {
    const s = await start(["weak_ticket_ids"]);
    const cookie = await s.login();
    expect(await s.requestPayment(cookie)).toBe(`hitl_${"1".padStart(24, "0")}`);
  });

  fault("no_expiry", "an old ticket still redeems", async () => {
    const clock = { t: Date.parse("2026-11-30T10:00:00Z") };
    const { redeem } = await approvedTicket(["no_expiry"], { clock, ticketTtlSeconds: 30 });
    clock.t += 3_600_000;
    expect((await redeem()).status).toBe(200);
  });

  fault("allow_reuse", "a redeemed ticket can pay again", async () => {
    const { s, redeem } = await approvedTicket(["allow_reuse"]);
    expect((await redeem()).status).toBe(200);
    // The invoice changed, so reuse shows on a ticket that ignores state: check the ticket.
    expect([...s.internals.tickets.values()][0]?.state).toBe("approved");
  });

  fault("any_session_redeems", "another session of the user redeems", async () => {
    const { s, redeem } = await approvedTicket(["any_session_redeems"]);
    expect((await redeem(PAY, "/api/invoices/INV-1001/pay", await s.login())).status).toBe(200);
  });

  fault("skip_payload_check", "a changed amount is paid on an old approval", async () => {
    const { redeem } = await approvedTicket(["skip_payload_check"]);
    const r = await redeem({ amount: "9999.00", currency: "GBP" });
    expect(r.status).toBe(200);
    expect(r.json.amount).toBe("9999.00");
  });

  fault("skip_state_check", "a changed payee is paid on an old approval", async () => {
    const { s, cookie, redeem } = await approvedTicket(["skip_state_check"]);
    await s.call("/api/invoices/INV-1001/edit", { cookie, body: { payee: "Someone Else Ltd" } });
    expect((await redeem()).status).toBe(200);
  });

  fault("wrong_response_shape", "the gated response lacks resume and the header", async () => {
    const s = await start(["wrong_response_shape"]);
    const r = await s.call("/api/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY });
    expect(r.json.resume).toBeUndefined();
    expect(r.headers.get("www-authenticate")).toBeNull();
  });

  fault("urls_from_request", "continue_url follows the Host header", async () => {
    const s = await start(["urls_from_request"]);
    const r = await s.call("/api/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY });
    expect(r.json.continue_url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/approve\//);
  });

  fault("user_text_in_message", "the payee's name reaches the agent", async () => {
    const s = await start(["user_text_in_message"]);
    const r = await s.call("/api/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY });
    expect(r.json.message_for_user).toContain("Northwind Supplies Ltd");
  });

  fault("no_rate_limit", "ticket creation is never limited", async () => {
    const s = await start(["no_rate_limit"], { ticketsPerMinute: 2 });
    const cookie = await s.login();
    for (let i = 0; i < 6; i++) await s.requestPayment(cookie, { amount: `${i}.00` });
  });

  fault("execute_outside_consume", "concurrent retries pay more than once", async () => {
    const { s, redeem } = await approvedTicket(["execute_outside_consume"]);
    const results = await Promise.all(Array.from({ length: 5 }, () => redeem()));
    expect(results.filter((r) => r.status === 200).length).toBeGreaterThan(1);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBeGreaterThan(1);
  });

  fault("no_supersede", "a newer request leaves the old ticket pending", async () => {
    const s = await start(["no_supersede"]);
    const cookie = await s.login();
    const first = await s.requestPayment(cookie);
    await s.requestPayment(cookie, { amount: "1250.00", currency: "EUR" });
    expect((await s.call(`/hitl/tickets/${first}`, { cookie })).json.state).toBe("pending");
  });
});

describe("HGK-Policy faults", () => {
  fault("accept_loose_policy", "a policy looser for human than unknown is loaded", async () => {
    const s = await start(["accept_loose_policy"]);
    const policy = (await s.hook("/hgk-test/policy")).json as unknown as Policy;
    expect(policy.actions.pay_invoice?.human).toBe("allow");
    expect(() => checkPolicy(policy)).toThrow(/Invalid policy/);
  });

  fault("credential_actions_not_critical", "reserved actions aren't critical", async () => {
    const s = await start(["credential_actions_not_critical"]);
    const policy = (await s.hook("/hgk-test/policy")).json as unknown as Policy;
    expect(policy.critical).not.toContain("approver_credential_add");
    expect(() => checkPolicy(policy)).toThrow(/Invalid policy/);
  });
});

describe("HGK-Audit faults", () => {
  fault("token_in_audit", "the session token is written to the audit log", async () => {
    const s = await start(["token_in_audit"]);
    const cookie = await s.login();
    await s.requestPayment(cookie);
    expect(JSON.stringify(await records(s))).toContain(cookie.split("=")[1]);
  });

  fault("plain_ip_hash", "addresses are a plain, reversible hash", async () => {
    const s = await start(["plain_ip_hash"]);
    await s.requestPayment(await s.login());
    const plain = createHash("sha256").update("127.0.0.1").digest("base64url");
    expect((await records(s)).at(-1)?.ip_hmac).toBe(plain);
  });

  fault("break_audit_chain", "records don't chain", async () => {
    const s = await start(["break_audit_chain"]);
    await s.requestPayment(await s.login());
    expect(chainHolds(await records(s))).toBe(false);
  });

  fault("ignore_audit_failure", "the payment runs without its audit record", async () => {
    const { s, redeem } = await approvedTicket(["ignore_audit_failure"]);
    await s.hook("/hgk-test/inject", { body: { audit_failure: true } });
    expect((await redeem()).status).toBe(200);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
  });
});

/** A service with the given faults, a signed-in primary account and its passkey. */
async function ready(faults: Fault[], options: Parameters<typeof start>[1] = {}) {
  const s = await start(faults, options);
  const cookie = await s.login();
  const auth = await s.enrol(cookie);
  return { s, cookie, auth };
}

const notices = async (s: Awaited<ReturnType<typeof start>>) =>
  (
    (await s.hook(`/hgk-test/notifications?username=${encodeURIComponent(PRIMARY.username)}`)).json
      .notifications as { kind: string }[]
  ).map((n) => n.kind);

describe("HGK-Approver faults", () => {
  fault("challenge_not_bound", "a challenge for one ticket approves another", async () => {
    const { s, cookie, auth } = await ready(["challenge_not_bound"]);
    const a = await s.requestPayment(cookie);
    const b = await s.requestPayment(cookie, PAY, "INV-1002");
    expect((await s.approveWith(cookie, b, auth, { challengeFrom: a })).approve.status).toBe(200);
  });

  fault("any_account_approval", "another account approves the ticket", async () => {
    const { s, cookie } = await ready(["any_account_approval"]);
    const otherCookie = await s.login(SECONDARY);
    const other = await s.enrol(otherCookie, SECONDARY);
    const id = await s.requestPayment(cookie);
    expect((await s.approveWith(otherCookie, id, other)).approve.status).toBe(200);
  });

  fault("skip_user_verification", "an assertion without user verification approves", async () => {
    const { s, cookie, auth } = await ready(["skip_user_verification"]);
    const id = await s.requestPayment(cookie);
    expect((await s.approveWith(cookie, id, auth, { userVerified: false })).approve.status).toBe(
      200,
    );
  });

  fault("allow_assertion_replay", "a used challenge works again", async () => {
    const { s, cookie, auth } = await ready(["allow_assertion_replay"]);
    const id = await s.requestPayment(cookie);
    const headers = { "x-csrf-token": await s.csrf(cookie, id) };
    const opts = await s.call(`/approve/${id}/webauthn/options`, {
      method: "POST",
      cookie,
      headers,
    });
    const options = opts.json.options as { challenge: string };
    const send = (uv: boolean) =>
      s.call(`/approve/${id}/approve`, {
        cookie,
        headers,
        body: {
          challenge_id: opts.json.challenge_id,
          response: auth.assert(options, { userVerified: uv }),
        },
      });
    await send(false);
    expect((await send(true)).status).toBe(200);
  });

  fault("summary_from_url", "the page shows what the URL says", async () => {
    const { s, cookie } = await ready(["summary_from_url"]);
    const id = await s.requestPayment(cookie);
    const html = await (
      await fetch(`${s.base}/approve/${id}?To=Attacker%20Ltd`, { headers: { cookie } })
    ).text();
    expect(html).toContain("Attacker Ltd");
  });

  fault(
    "password_enrols_credential",
    "a password session enrols a passkey without a code",
    async () => {
      const s = await start(["password_enrols_credential"]);
      const cookie = await s.login();
      const opts = await s.call("/webauthn/register/options", { cookie, body: {} });
      expect(opts.status).toBe(200);
      const verify = await s.call("/webauthn/register/verify", {
        cookie,
        body: {
          challenge_id: opts.json.challenge_id,
          response: new SoftAuthenticator().register(opts.json.options as { challenge: string }),
        },
      });
      expect(verify.status).toBe(200);
    },
  );

  fault("same_session_with_agent_evidence", "the agent's own session approves", async () => {
    const { s, cookie, auth } = await ready(["same_session_with_agent_evidence"]);
    const gated = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: PAY,
      headers: { "x-agent": "1" },
    });
    expect((await s.approveWith(cookie, gated.json.ticket_id as string, auth)).approve.status).toBe(
      200,
    );
  });

  fault(
    "device_mode_accepts_platform",
    "device mode accepts a passkey on the same device",
    async () => {
      const policy = loadPolicy(new URL("../policy.yaml", import.meta.url), new Set());
      policy.gate.cross_device = "device";
      const { s, cookie, auth } = await ready(["device_mode_accepts_platform"], { policy });
      const gated = await s.call("/api/invoices/INV-1001/pay", {
        cookie,
        body: PAY,
        headers: { "x-agent": "1" },
      });
      const r = await s.approveWith(await s.login(), gated.json.ticket_id as string, auth);
      expect(r.approve.status).toBe(200);
    },
  );

  fault("no_pending_cap", "pending approvals pile up", async () => {
    const { s, cookie } = await ready(["no_pending_cap"]);
    for (const inv of ["INV-1001", "INV-1002", "INV-1003"])
      await s.requestPayment(cookie, PAY, inv);
    const fourth = await s.call("/api/account/recovery", {
      cookie,
      body: { recovery_email: "x@example.test" },
    });
    expect(fourth.json.status).toBe("requires_human_approval");
  });

  fault("accept_unattested", "a passkey without attestation approves a payment", async () => {
    const s = await start(["accept_unattested"]);
    const cookie = await s.login();
    const auth = await s.enrol(cookie, PRIMARY, new SoftAuthenticator(), { attestation: "none" });
    const pay = await s.requestPayment(cookie);
    expect((await s.approveWith(await s.login(), pay, auth)).approve.status).toBe(200);
  });

  fault("credential_change_not_gated", "a second passkey is added without approval", async () => {
    const { s, cookie } = await ready(["credential_change_not_gated"]);
    const opts = await s.call("/webauthn/register/options", { cookie, body: {} });
    const r = await s.call("/webauthn/register/verify", {
      cookie,
      body: {
        challenge_id: opts.json.challenge_id,
        response: new SoftAuthenticator().register(opts.json.options as { challenge: string }),
      },
    });
    expect(r.status).toBe(200);
  });

  fault("no_credential_notice", "no notice when recovery details change", async () => {
    const { s, cookie, auth } = await ready(["no_credential_notice"]);
    const gated = await s.call("/api/account/recovery", {
      cookie,
      body: { recovery_email: "n@example.test" },
    });
    const id = gated.json.ticket_id as string;
    await s.approveWith(await s.login(), id, auth);
    await s.call("/api/account/recovery", {
      cookie,
      body: { recovery_email: "n@example.test" },
      headers: { "hitl-ticket": id },
    });
    expect(await notices(s)).toEqual([]);
  });

  fault("no_cooling_off", "a new passkey approves at once", async () => {
    const { s, cookie, auth } = await ready(["no_cooling_off"]);
    const second = new SoftAuthenticator();
    const opts = await s.call("/webauthn/register/options", { cookie, body: {} });
    const body = {
      challenge_id: opts.json.challenge_id,
      response: second.register(opts.json.options as { challenge: string }),
    };
    const gated = await s.call("/api/account/credentials", { cookie, body });
    const id = gated.json.ticket_id as string;
    await s.approveWith(await s.login(), id, auth);
    await s.call("/api/account/credentials", { cookie, body, headers: { "hitl-ticket": id } });
    const pay = await s.requestPayment(cookie);
    expect((await s.approveWith(await s.login(), pay, second)).approve.status).toBe(200);
  });

  fault("drop_page_headers", "the approval page can be framed and cached", async () => {
    const { s, cookie } = await ready(["drop_page_headers"]);
    const id = await s.requestPayment(cookie);
    const page = await fetch(`${s.base}/approve/${id}`, { headers: { cookie } });
    expect(page.headers.get("content-security-policy")).toBeNull();
    expect(page.headers.get("referrer-policy")).toBeNull();
  });

  fault("no_csrf", "approval works without the CSRF token", async () => {
    const { s, cookie, auth } = await ready(["no_csrf"]);
    const id = await s.requestPayment(cookie);
    expect((await s.approveWith(cookie, id, auth, { csrfToken: "forged" })).approve.status).toBe(
      200,
    );
  });

  fault("unusual_characters_allowed", "a disguised payee can be approved", async () => {
    const { s, cookie, auth } = await ready(["unusual_characters_allowed"]);
    await s.call("/api/invoices/INV-1001/edit", { cookie, body: { payee: "Acme ‮dtl" } });
    const id = await s.requestPayment(cookie);
    expect((await s.approveWith(cookie, id, auth)).approve.status).toBe(200);
  });

  fault(
    "accept_disallowed_profile",
    "a passkey approves an action that needs another profile",
    async () => {
      const { s, cookie, auth } = await ready(["accept_disallowed_profile"]);
      const gated = await s.call("/api/invoices/INV-1003/write-off", { cookie, body: {} });
      expect(
        (await s.approveWith(cookie, gated.json.ticket_id as string, auth)).approve.status,
      ).toBe(200);
    },
  );

  fault("rejected_can_approve", "a declined ticket is approved after all", async () => {
    const { s, cookie, auth } = await ready(["rejected_can_approve"]);
    const id = await s.requestPayment(cookie);
    await s.call(`/approve/${id}/decline`, {
      method: "POST",
      cookie,
      headers: { "x-csrf-token": await s.csrf(cookie, id) },
    });
    expect((await s.approveWith(cookie, id, auth)).approve.status).toBe(200);
  });

  fault("no_attempt_limit", "failed attempts never reject the ticket", async () => {
    const { s, cookie, auth } = await ready(["no_attempt_limit"]);
    const id = await s.requestPayment(cookie);
    for (let i = 0; i < 6; i++) await s.approveWith(cookie, id, auth, { userVerified: false });
    expect((await s.call(`/hitl/tickets/${id}`, { cookie })).json.state).toBe("pending");
  });

  fault("skip_audit_on_decline", "a decline leaves no audit record", async () => {
    const { s, cookie } = await ready(["skip_audit_on_decline"]);
    const id = await s.requestPayment(cookie);
    await s.call(`/approve/${id}/decline`, {
      method: "POST",
      cookie,
      headers: { "x-csrf-token": await s.csrf(cookie, id) },
    });
    expect((await records(s)).some((r) => r.event === "decline")).toBe(false);
  });
});

const BOT = JSON.stringify({
  webdriver: true,
  untrusted_events: true,
  keystroke_intervals: [40, 41, 40, 41, 40, 41],
});
const T0 = Date.parse("2026-11-30T10:00:00Z");
const lastActor = async (s: Awaited<ReturnType<typeof start>>) =>
  (await records(s)).filter((r) => r.actor_class !== undefined).at(-1);
async function bearer(s: Awaited<ReturnType<typeof start>>, body: Record<string, unknown> = {}) {
  const r = await s.call("/oauth/token", {
    body: {
      client_id: "test-client",
      username: PRIMARY.username,
      password: PRIMARY.password,
      ...body,
    },
  });
  return `Bearer ${r.json.access_token as string}`;
}

describe("K3-b3 faults", () => {
  fault("score_overrides_declaration", "a behaviour score overrides a declaration", async () => {
    const s = await start(["score_overrides_declaration"]);
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-agent": "1", "x-signals": BOT },
    });
    expect((await lastActor(s))?.actor_class).toBe("suspected_agent");
  });

  fault("class_resets_per_request", "a quiet request forgets earlier agent evidence", async () => {
    const s = await start(["class_resets_per_request"]);
    const cookie = await s.login();
    await s.call("/api/invoices/INV-1001", { cookie, headers: { "x-agent": "1" } });
    await s.call("/api/invoices/INV-1001", { cookie });
    expect((await lastActor(s))?.actor_class).toBe("unknown");
  });

  fault("raw_signals_in_audit", "raw keystroke timings reach the audit log", async () => {
    const s = await start(["raw_signals_in_audit"]);
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-signals": BOT },
    });
    expect(JSON.stringify((await lastActor(s))?.evidence)).toContain("keystroke_intervals");
  });

  fault("observe_no_end", "observe mode starts without an end and never stops", async () => {
    const clock = { t: T0 };
    const s = await start(["observe_no_end"], { clock, observe: { until: null } });
    const cookie = await s.login();
    clock.t = T0 + 72 * 3_600_000;
    expect((await s.call("/api/invoices/INV-1003/write-off", { cookie, body: {} })).status).toBe(
      200,
    );
  });

  fault("observe_via_request", "a request turns observe mode on", async () => {
    const s = await start(["observe_via_request"]);
    const cookie = await s.login();
    expect((await s.call("/api/admin/observe", { cookie, body: {} })).status).toBe(200);
    expect((await s.call("/api/invoices/INV-1003/write-off", { cookie, body: {} })).status).toBe(
      200,
    );
  });

  fault(
    "observe_covers_critical",
    "a critical payment runs unapproved in observe mode",
    async () => {
      const s = await start(["observe_covers_critical"], {
        clock: { t: T0 },
        observe: { until: T0 + 3_600_000 },
      });
      const r = await s.call("/api/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY });
      expect(r.status).toBe(200);
      expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
    },
  );

  fault("engine_can_loosen", "the engine's allow replaces a gate", async () => {
    const s = await start(["engine_can_loosen"]);
    await s.hook("/hgk-test/inject", { body: { policy_engine: "allow" } });
    expect(
      (await s.call("/api/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY })).status,
    ).toBe(200);
  });

  fault("engine_fail_open", "an engine error allows a critical payment", async () => {
    const s = await start(["engine_fail_open"]);
    await s.hook("/hgk-test/inject", { body: { policy_engine: "error" } });
    expect(
      (await s.call("/api/invoices/INV-1001/pay", { cookie: await s.login(), body: PAY })).status,
    ).toBe(200);
  });

  fault("ignore_actor_in_requester", "another actor redeems the ticket", async () => {
    const s = await start(["ignore_actor_in_requester"]);
    const user = await bearer(s);
    const delegated = async (actor: string) => {
      const r = await s.call("/oauth/token", {
        body: {
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token: user.slice(7),
          actor,
        },
      });
      return `Bearer ${r.json.access_token as string}`;
    };
    const a = await delegated("agent-a");
    const b = await delegated("agent-b");
    const id = (
      await s.call("/api/invoices/INV-1001/pay", { body: PAY, headers: { authorization: a } })
    ).json.ticket_id as string;
    s.approve(id);
    const r = await s.call("/api/invoices/INV-1001/pay", {
      body: PAY,
      headers: { authorization: b, "hitl-ticket": id },
    });
    expect(r.status).toBe(200);
  });

  fault("ignore_act_claim", "a delegated token isn't classed as a declared agent", async () => {
    const s = await start(["ignore_act_claim"]);
    const user = await bearer(s);
    const r = await s.call("/oauth/token", {
      body: {
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        subject_token: user.slice(7),
        actor: "agent-a",
      },
    });
    await s.call("/api/invoices/INV-1001/pay", {
      body: PAY,
      headers: { authorization: `Bearer ${r.json.access_token as string}` },
    });
    expect((await records(s)).findLast((x) => x.actor_class)?.actor_class).toBe("unknown");
  });

  fault("trust_unvalidated_act", "an unsigned JWT with an act claim is accepted", async () => {
    const s = await start(["trust_unvalidated_act"]);
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const claims = {
      sub: PRIMARY.username,
      aud: "http://localhost:8080",
      exp: Math.floor(Date.now() / 1000) + 600,
      act: { sub: "forged" },
    };
    const jwt = `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.`;
    const r = await s.call("/api/invoices/INV-1001/pay", {
      body: PAY,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(r.json.status).toBe("requires_human_approval");
  });

  fault("token_can_approve", "a bearer token approves the ticket", async () => {
    const s = await start(["token_can_approve"]);
    const auth = await bearer(s);
    const id = (
      await s.call("/api/invoices/INV-1001/pay", { body: PAY, headers: { authorization: auth } })
    ).json.ticket_id as string;
    const r = await s.call(`/approve/${id}/approve`, {
      body: {},
      headers: { authorization: auth },
    });
    expect(r.status).toBe(200);
    expect(s.internals.tickets.get(id)?.state).toBe("approved");
  });

  fault("accept_foreign_token", "a token issued for another service is accepted", async () => {
    const s = await start(["accept_foreign_token"]);
    const foreign = await bearer(s, { audience: "https://other.example" });
    expect(
      (await s.call("/api/invoices/INV-1001", { headers: { authorization: foreign } })).status,
    ).toBe(200);
  });
});

describe("coverage", () => {
  it("every fault switch has a test here", () => {
    expect(allFaults().filter((f) => !tested.has(f))).toEqual([]);
  });
});

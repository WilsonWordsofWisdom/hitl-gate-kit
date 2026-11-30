// Each fault switch breaks its requirement. The baseline (every switch off) is in
// service.test.ts; here each switch is turned on alone and the fault is observed.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chainHolds, type AuditRecord } from "../src/audit.ts";
import { implementedFaults, type Fault } from "../src/faults.ts";
import { checkPolicy, type Policy } from "../src/policy.ts";
import { SECONDARY, start } from "./helpers.ts";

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

describe("coverage", () => {
  it("every fault switch built so far has a test here", () => {
    expect(implementedFaults().filter((f) => !tested.has(f))).toEqual([]);
  });
});

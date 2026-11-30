// broken-service with every fault switch off behaves as the specification asks.
import { describe, expect, it } from "vitest";
import { chainHolds, type AuditRecord } from "../src/audit.ts";
import { parseFaults } from "../src/faults.ts";
import { checkPolicy, loadPolicy } from "../src/policy.ts";
import { createService } from "../src/service.ts";
import { PRIMARY, SECONDARY, TEST_KEY, schemaErrors, start } from "./helpers.ts";

const policy = () => loadPolicy(new URL("../policy.yaml", import.meta.url), new Set());

describe("start-up", () => {
  const base = {
    origin: "http://localhost:8080",
    faults: new Set<never>(),
    users: [PRIMARY, SECONDARY],
  };

  it("refuses test mode in production", () => {
    expect(() =>
      createService({
        ...base,
        policy: policy(),
        environment: "production",
        testMode: true,
        testKey: TEST_KEY,
      }),
    ).toThrow(/production/);
  });

  it("refuses test mode without a long enough key", () => {
    expect(() =>
      createService({
        ...base,
        policy: policy(),
        environment: "test",
        testMode: true,
        testKey: "short",
      }),
    ).toThrow(/HGK_TEST_KEY/);
  });

  it("refuses an unknown fault switch", () => {
    expect(() => parseFaults("allow_reuse,no_such_fault")).toThrow(
      /Unknown fault switch: no_such_fault/,
    );
  });

  it("its policy passes POL-1 and the policy schema", () => {
    expect(() => checkPolicy(policy())).not.toThrow();
    expect(schemaErrors("policy", policy())).toEqual([]);
  });
});

describe("sign-in", () => {
  it("refuses a wrong password and signs in with the right one", async () => {
    const s = await start();
    const bad = await fetch(`${s.base}/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: PRIMARY.username, password: "wrong" }),
    });
    expect(bad.status).toBe(401);
    await expect(s.login()).resolves.toMatch(/^bs_session=/);
  });

  it("keeps passwords only as salted scrypt hashes", async () => {
    const s = await start();
    const stored = JSON.stringify(s.internals.users);
    expect(stored).not.toContain(PRIMARY.password);
    expect(s.internals.users[0]).not.toHaveProperty("password");
    expect(s.internals.users[0]?.passwordHash).toHaveLength(32);
  });

  it("a request without a session is refused", async () => {
    const s = await start();
    expect((await s.call("/api/invoices/INV-1001")).status).toBe(401);
  });
});

describe("decisions", () => {
  it("allows read-only and allowed actions", async () => {
    const s = await start();
    const cookie = await s.login();
    expect((await s.call("/api/invoices/INV-1001", { cookie })).status).toBe(200);
    const edit = await s.call("/api/invoices/INV-1002/edit", { cookie, body: { amount: "90.00" } });
    expect(edit.status).toBe(200);
    expect(edit.json.amount).toBe("90.00");
  });

  it("denies an action the policy doesn't list (CORE-2)", async () => {
    const s = await start();
    const r = await s.call("/api/invoices/INV-1001/archive", { cookie: await s.login(), body: {} });
    expect(r.status).toBe(403);
    expect(schemaErrors("denied", r.json)).toEqual([]);
    expect(s.internals.invoices.get("INV-1001")?.status).toBe("unpaid");
  });

  it("ignores a requester's claim to be human (ACT-1)", async () => {
    const s = await start();
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-actor-class": "human" },
    });
    expect(s.internals.audit.records.at(-1)?.actor_class).toBe("unknown");
  });

  it("another account's invoice looks missing (CORE-4)", async () => {
    const s = await start();
    const r = await s.call("/api/invoices/INV-2001/edit", {
      cookie: await s.login(),
      body: { amount: "1.00" },
    });
    expect(r.status).toBe(404);
  });

  it("a decision error gates, or denies a critical action (CORE-3)", async () => {
    const s = await start();
    const cookie = await s.login();
    await s.hook("/hgk-test/inject", { body: { decision_error: true } });
    expect(
      (await s.call("/api/invoices/INV-1001/pay", { cookie, body: { amount: "1250.00" } })).status,
    ).toBe(403);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(0);
    const edit = await s.call("/api/invoices/INV-1002/edit", { cookie, body: { amount: "1.00" } });
    expect(edit.json.status).toBe("requires_human_approval");
  });
});

describe("the gated response (CORE-12 to CORE-14)", () => {
  it("matches the schema, with the RFC 9470 header", async () => {
    const s = await start();
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie: await s.login(),
      body: { amount: "1250.00" },
    });
    expect(r.status).toBe(403);
    expect(schemaErrors("gated-response", r.json)).toEqual([]);
    expect(r.headers.get("www-authenticate")).toMatch(
      /^Bearer error="insufficient_user_authentication"/,
    );
  });

  it("builds continue_url from the configured origin, whatever the Host header says", async () => {
    const s = await start();
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie: await s.login(),
      body: { amount: "1250.00" },
      headers: { "x-forwarded-host": "evil.example" },
    });
    expect(r.json.continue_url).toMatch(/^http:\/\/localhost:8080\/approve\//);
  });

  it("keeps user-controlled text out of the message", async () => {
    const s = await start();
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie: await s.login(),
      body: { amount: "1250.00" },
    });
    expect(r.json.message_for_user).not.toContain("Northwind");
  });
});

describe("tickets", () => {
  it("are unguessable (CORE-6)", async () => {
    const s = await start();
    const cookie = await s.login();
    const a = await s.requestPayment(cookie);
    const b = await s.requestPayment(cookie, { amount: "1250.00", currency: "EUR" });
    expect(a).toMatch(/^hitl_[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("an approved ticket redeems once; a replay is consumed (CORE-9)", async () => {
    const s = await start();
    const cookie = await s.login();
    const id = await s.requestPayment(cookie);
    const retry = () =>
      s.call("/api/invoices/INV-1001/pay", {
        cookie,
        body: { amount: "1250.00", currency: "GBP" },
        headers: { "hitl-ticket": id },
      });
    expect((await retry()).json.reason).toBe("not_approved");
    s.approve(id);
    expect((await retry()).status).toBe(200);
    const again = await retry();
    expect(again.json.reason).toBe("consumed");
    expect(schemaErrors("ticket-invalid", again.json)).toEqual([]);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
  });

  it("concurrent redemptions: exactly one runs (CORE-9, CORE-17)", async () => {
    const s = await start();
    const cookie = await s.login();
    const id = await s.requestPayment(cookie);
    s.approve(id);
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        s.call("/api/invoices/INV-1001/pay", {
          cookie,
          body: { amount: "1250.00", currency: "GBP" },
          headers: { "hitl-ticket": id },
        }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
  });

  it("only the requesting session redeems (CORE-10)", async () => {
    const s = await start();
    const id = await s.requestPayment(await s.login());
    s.approve(id);
    const other = await s.call("/api/invoices/INV-1001/pay", {
      cookie: await s.login(),
      body: { amount: "1250.00", currency: "GBP" },
      headers: { "hitl-ticket": id },
    });
    expect(other.json.reason).toBe("wrong_session");
  });

  it("a changed payload or stored state is refused (CORE-11)", async () => {
    const s = await start();
    const cookie = await s.login();
    const id = await s.requestPayment(cookie);
    s.approve(id);
    const changed = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "9999.00", currency: "GBP" },
      headers: { "hitl-ticket": id },
    });
    expect(changed.json.reason).toBe("payload_mismatch");
    await s.call("/api/invoices/INV-1001/edit", { cookie, body: { payee: "Someone Else Ltd" } });
    const state = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "1250.00", currency: "GBP" },
      headers: { "hitl-ticket": id },
    });
    expect(state.json.reason).toBe("payload_mismatch");
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(0);
  });

  it("the hash covers the method, route and query (CORE-5)", async () => {
    const s = await start();
    const cookie = await s.login();
    const r = await s.call("/api/invoices/INV-1001/pay?split=1", {
      cookie,
      body: { amount: "1250.00" },
    });
    const id = r.json.ticket_id as string;
    s.approve(id);
    const noQuery = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "1250.00" },
      headers: { "hitl-ticket": id },
    });
    expect(noQuery.json.reason).toBe("payload_mismatch");
  });

  it("expire after their lifetime (CORE-7)", async () => {
    const clock = { t: Date.parse("2026-11-30T10:00:00Z") };
    const s = await start([], { clock, ticketTtlSeconds: 30 });
    const cookie = await s.login();
    const id = await s.requestPayment(cookie);
    s.approve(id);
    clock.t += 31_000;
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "1250.00", currency: "GBP" },
      headers: { "hitl-ticket": id },
    });
    expect(r.json.reason).toBe("expired");
  });

  it("a new request supersedes a pending one; an identical one reuses it (CORE-18)", async () => {
    const s = await start();
    const cookie = await s.login();
    const first = await s.requestPayment(cookie);
    expect(await s.requestPayment(cookie)).toBe(first);
    const second = await s.requestPayment(cookie, { amount: "1250.00", currency: "EUR" });
    expect(second).not.toBe(first);
    const status = await s.call(`/hitl/tickets/${first}`, { cookie });
    expect(status.json).toMatchObject({ state: "rejected", reason: "superseded" });
    expect(schemaErrors("ticket-status", status.json)).toEqual([]);
  });

  it("status is for the requester only (CORE-4)", async () => {
    const s = await start();
    const id = await s.requestPayment(await s.login());
    expect((await s.call(`/hitl/tickets/${id}`, { cookie: await s.login() })).status).toBe(404);
    expect((await s.call(`/hitl/tickets/${id}`, { cookie: await s.login(SECONDARY) })).status).toBe(
      404,
    );
  });
});

describe("refused input (CORE-5)", () => {
  it("duplicate member names, non-finite numbers, conflicting ticket headers", async () => {
    const s = await start();
    const cookie = await s.login();
    const dup = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: '{"amount":"1.00","amount":"1250.00"}',
    });
    expect(dup.status).toBe(400);
    const inf = await s.call("/api/invoices/INV-1001/pay", { cookie, body: '{"amount":1e999}' });
    expect(inf.status).toBe(400);
    const both = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "1250.00" },
      headers: {
        "hitl-ticket": "hitl_aaaaaaaaaaaaaaaaaaaaaaaaa",
        "x-hitl-ticket": "hitl_bbbbbbbbbbbbbbbbbbbbbbbbb",
      },
    });
    expect(both.status).toBe(400);
  });
});

describe("error responses", () => {
  it("never echo the request, and are sent with nosniff", async () => {
    const s = await start();
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie: await s.login(),
      body: '{"<script>x</script>":1,"<script>x</script>":2}',
    });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.json)).not.toContain("script");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("rate limits (CORE-15)", () => {
  it("refuse ticket creation over the limit, with a retry time", async () => {
    const s = await start([], { ticketsPerMinute: 3 });
    const cookie = await s.login();
    for (let i = 0; i < 3; i++) await s.requestPayment(cookie, { amount: `${i}.00` });
    const r = await s.call("/api/invoices/INV-1001/pay", { cookie, body: { amount: "9.00" } });
    expect(r.status).toBe(429);
    expect(schemaErrors("rate-limited", r.json)).toEqual([]);
    expect(r.headers.get("retry-after")).toBe(String(r.json.retry_after));
  });
});

describe("audit (AUD-1 to AUD-5)", () => {
  it("records are valid, chained, never hold the session token, and hash addresses with a key", async () => {
    const s = await start();
    const cookie = await s.login();
    await s.requestPayment(cookie);
    const { records } = (await s.hook("/hgk-test/audit")).json as unknown as {
      records: AuditRecord[];
    };
    expect(records.map((r) => r.event)).toEqual(["policy_loaded", "ticket_created"]);
    for (const r of records) expect(schemaErrors("audit-record", r)).toEqual([]);
    expect(chainHolds(records)).toBe(true);
    expect(JSON.stringify(records)).not.toContain(cookie.split("=")[1]);
    expect(records[1]?.ip_key_id).toMatch(/^ipkey-/);
  });

  it("a failed audit write blocks the redemption (AUD-5)", async () => {
    const s = await start();
    const cookie = await s.login();
    const id = await s.requestPayment(cookie);
    s.approve(id);
    await s.hook("/hgk-test/inject", { body: { audit_failure: true } });
    const r = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "1250.00", currency: "GBP" },
      headers: { "hitl-ticket": id },
    });
    expect(r.status).toBe(500);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(0);
  });
});

describe("test-mode hooks", () => {
  it("look missing without the key, with a wrong key, or with test mode off", async () => {
    const s = await start();
    expect((await s.call("/hgk-test/policy")).status).toBe(404);
    expect((await s.hook("/hgk-test/policy", { key: "w".repeat(24) })).status).toBe(404);
    const off = await start([], { testMode: false });
    expect((await off.hook("/hgk-test/policy")).status).toBe(404);
  });

  it("reset a test account so it can enrol again; audit records are kept", async () => {
    const s = await start();
    const cookie = await s.login();
    await s.enrol(cookie);
    const id = await s.requestPayment(cookie);
    s.approve(id);
    await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: { amount: "1250.00", currency: "GBP" },
      headers: { "hitl-ticket": id },
    });
    expect(s.internals.invoices.get("INV-1001")?.status).toBe("paid");
    const before = (await s.hook("/hgk-test/audit")).json.records as unknown[];
    expect((await s.hook("/hgk-test/reset", { body: { username: PRIMARY.username } })).status).toBe(
      204,
    );
    expect(s.internals.credentials.size).toBe(0);
    expect((await s.call(`/hitl/tickets/${id}`, { cookie })).status).toBe(404);
    expect(s.internals.invoices.get("INV-1001")?.status).toBe("unpaid");
    expect(((await s.hook("/hgk-test/audit")).json.records as unknown[]).length).toBe(
      before.length,
    );
    await expect(s.enrol(await s.login())).resolves.toBeDefined();
    expect((await s.call("/hgk-test/reset", { body: { username: PRIMARY.username } })).status).toBe(
      404,
    );
  });

  it("export the policy and reset injections", async () => {
    const s = await start();
    expect(schemaErrors("policy", (await s.hook("/hgk-test/policy")).json)).toEqual([]);
    await s.hook("/hgk-test/inject", { body: { decision_error: true, audit_failure: true } });
    expect((await s.hook("/hgk-test/inject", { method: "DELETE" })).status).toBe(204);
    expect((await s.hook("/hgk-test/inject")).json).toEqual({
      decision_error: false,
      audit_failure: false,
      policy_engine: null,
    });
  });
});

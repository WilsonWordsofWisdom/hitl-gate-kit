// Actor evidence (ACT-2, ACT-3, AUD-6), the policy-engine stub (POL-2), observe
// mode (CORE-16) and bearer tokens (CORE-10), with every fault switch off.
import { describe, expect, it } from "vitest";
import type { AuditRecord } from "../src/audit.ts";
import { loadPolicy } from "../src/policy.ts";
import { createService } from "../src/service.ts";
import { PRIMARY, SECONDARY, TEST_KEY, start } from "./helpers.ts";

const PAY = { amount: "1250.00", currency: "GBP" };
const BOT = JSON.stringify({
  webdriver: true,
  untrusted_events: true,
  keystroke_intervals: [40, 41, 40, 41, 40, 41],
});
const T0 = Date.parse("2026-11-30T10:00:00Z");

const lastDecision = async (s: Awaited<ReturnType<typeof start>>) => {
  const records = (await s.hook("/hgk-test/audit")).json.records as AuditRecord[];
  return records.filter((r) => r.actor_class !== undefined).at(-1);
};

async function token(s: Awaited<ReturnType<typeof start>>, body: Record<string, unknown> = {}) {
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

describe("actor evidence (ACT-2, ACT-3)", () => {
  it("a declaration outranks a behaviour score", async () => {
    const s = await start();
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-agent": "1", "x-signals": BOT },
    });
    expect(await lastDecision(s)).toMatchObject({
      actor_class: "declared_agent",
      actor_rule: "self_declaration",
    });
  });

  it("protocol identity outranks a self-declaration", async () => {
    const s = await start();
    await s.call("/api/invoices/INV-1001", {
      headers: { authorization: await token(s, { agent: true }), "x-agent": "1" },
    });
    expect(await lastDecision(s)).toMatchObject({
      actor_class: "declared_agent",
      actor_rule: "protocol_identity",
    });
  });

  it("a high behaviour score alone gives a suspected agent", async () => {
    const s = await start();
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-signals": BOT },
    });
    expect(await lastDecision(s)).toMatchObject({
      actor_class: "suspected_agent",
      actor_rule: "behaviour_score",
    });
  });

  it("agent evidence stays with the session; a new session starts unknown", async () => {
    const s = await start();
    const cookie = await s.login();
    await s.call("/api/invoices/INV-1001", { cookie, headers: { "x-agent": "1" } });
    await s.call("/api/invoices/INV-1001", { cookie });
    expect(await lastDecision(s)).toMatchObject({
      actor_class: "declared_agent",
      actor_rule: "earlier_evidence",
    });
    await s.call("/api/invoices/INV-1001", { cookie: await s.login() });
    expect((await lastDecision(s))?.actor_class).toBe("unknown");
  });

  it("audit evidence names the signals and score, not raw behaviour data (AUD-6)", async () => {
    const s = await start();
    await s.call("/api/invoices/INV-1001", {
      cookie: await s.login(),
      headers: { "x-signals": BOT },
    });
    const evidence = (await lastDecision(s))?.evidence;
    expect(evidence).toEqual({
      rule: "behaviour_score",
      signals: ["webdriver", "untrusted_events", "regular_timing"],
      score: 95,
    });
    expect(JSON.stringify(evidence)).not.toContain("keystroke");
  });
});

describe("policy engine (POL-2)", () => {
  it("can make a decision stricter, never looser; its errors fail closed", async () => {
    const s = await start();
    const cookie = await s.login();
    await s.hook("/hgk-test/inject", { body: { policy_engine: "allow" } });
    expect((await s.call("/api/invoices/INV-1001/pay", { cookie, body: PAY })).json.status).toBe(
      "requires_human_approval",
    );
    await s.hook("/hgk-test/inject", { body: { policy_engine: "deny" } });
    expect(
      (await s.call("/api/invoices/INV-1002/edit", { cookie, body: { amount: "1.00" } })).status,
    ).toBe(403);
    await s.hook("/hgk-test/inject", { body: { policy_engine: "error" } });
    expect(
      (await s.call("/api/invoices/INV-1002/edit", { cookie, body: { amount: "1.00" } })).json
        .status,
    ).toBe("requires_human_approval");
    expect((await s.call("/api/invoices/INV-1001/pay", { cookie, body: PAY })).json.status).toBe(
      "denied",
    );
  });
});

describe("observe mode (CORE-16)", () => {
  const base = {
    origin: "http://localhost:8080",
    environment: "test" as const,
    testMode: true,
    testKey: TEST_KEY,
    faults: new Set<never>(),
    policy: loadPolicy(new URL("../policy.yaml", import.meta.url), new Set()),
    users: [PRIMARY, SECONDARY],
    now: () => T0,
  };

  it("needs an end time, at most 24 hours ahead", () => {
    expect(() => createService({ ...base, observe: { until: null } })).toThrow(/end time/);
    expect(() => createService({ ...base, observe: { until: T0 + 25 * 3_600_000 } })).toThrow(
      /24 hours/,
    );
    expect(() => createService({ ...base, observe: { until: T0 + 3_600_000 } })).not.toThrow();
  });

  it("runs gated actions but never critical ones; deny stays; it is announced and ends by itself", async () => {
    const clock = { t: T0 };
    const s = await start([], { clock, observe: { until: T0 + 3_600_000 } });
    const cookie = await s.login();
    const writeOff = await s.call("/api/invoices/INV-1003/write-off", { cookie, body: {} });
    expect(writeOff.status).toBe(200);
    expect((await s.call("/api/invoices/INV-1001/pay", { cookie, body: PAY })).json.status).toBe(
      "requires_human_approval",
    );
    expect(
      (
        await s.call("/api/account/recovery", {
          cookie,
          body: { recovery_email: "x@example.test" },
        })
      ).json.status,
    ).toBe("requires_human_approval");
    expect((await s.call("/api/invoices/INV-1001/archive", { cookie, body: {} })).status).toBe(403);
    expect((await s.call("/api/notices", { cookie })).json.observe_mode).toMatchObject({
      until: new Date(T0 + 3_600_000).toISOString(),
    });
    expect((await s.call("/api/admin/observe", { cookie, body: {} })).status).toBe(404);

    clock.t = T0 + 3_600_001;
    expect(
      (await s.call("/api/invoices/INV-1002/write-off", { cookie, body: {} })).json.status,
    ).toBe("requires_human_approval");
    const events = ((await s.hook("/hgk-test/audit")).json.records as AuditRecord[]).map(
      (r) => r.event,
    );
    expect(events).toContain("observe_mode_on");
    expect(events).toContain("observe_mode_off");
  });
});

describe("bearer tokens (CORE-10)", () => {
  it("only the same client and user redeems; tokens for another service are refused", async () => {
    const s = await start();
    const auth = await token(s);
    const gated = await s.call("/api/invoices/INV-1001/pay", {
      body: PAY,
      headers: { authorization: auth },
    });
    const id = gated.json.ticket_id as string;
    s.approve(id);
    const otherClient = await token(s, { client_id: "another-client" });
    expect(
      (
        await s.call("/api/invoices/INV-1001/pay", {
          body: PAY,
          headers: { authorization: otherClient, "hitl-ticket": id },
        })
      ).json.reason,
    ).toBe("wrong_session");
    expect(
      (
        await s.call("/api/invoices/INV-1001/pay", {
          body: PAY,
          headers: { authorization: auth, "hitl-ticket": id },
        })
      ).status,
    ).toBe(200);
    const foreign = await token(s, { audience: "https://other.example" });
    expect(
      (await s.call("/api/invoices/INV-1001", { headers: { authorization: foreign } })).status,
    ).toBe(401);
  });

  it("a delegated token's actor is part of the requester (CORE-10, RFC 8693)", async () => {
    const s = await start();
    const user = await token(s);
    const delegated = async (actor: string) => {
      const r = await s.call("/oauth/token", {
        body: {
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token: user.slice(7),
          actor,
        },
      });
      expect(r.json.act).toEqual({ sub: actor });
      return `Bearer ${r.json.access_token as string}`;
    };
    const a = await delegated("agent-a");
    const b = await delegated("agent-b");
    const id = (
      await s.call("/api/invoices/INV-1001/pay", { body: PAY, headers: { authorization: a } })
    ).json.ticket_id as string;
    expect(await lastDecision(s)).toMatchObject({
      actor_class: "declared_agent",
      actor_rule: "protocol_identity",
    });
    s.approve(id);
    const other = await s.call("/api/invoices/INV-1001/pay", {
      body: PAY,
      headers: { authorization: b, "hitl-ticket": id },
    });
    expect(other.json.reason).toBe("wrong_session");
    const same = await s.call("/api/invoices/INV-1001/pay", {
      body: PAY,
      headers: { authorization: a, "hitl-ticket": id },
    });
    expect(same.status).toBe(200);
  });

  it("can't approve or enrol passkeys", async () => {
    const s = await start();
    const auth = await token(s);
    const id = (
      await s.call("/api/invoices/INV-1001/pay", { body: PAY, headers: { authorization: auth } })
    ).json.ticket_id as string;
    expect(
      (
        await s.call(`/approve/${id}/webauthn/options`, {
          method: "POST",
          headers: { authorization: auth },
        })
      ).json.error,
    ).toBe("browser_session_required");
    expect(
      (await s.call("/webauthn/register/options", { body: {}, headers: { authorization: auth } }))
        .status,
    ).toBe(403);
  });
});

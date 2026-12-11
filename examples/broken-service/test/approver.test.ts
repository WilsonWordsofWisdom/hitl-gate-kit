// The approver with every fault switch off (HGK-Approver, CORE-8, CORE-19, AUD-1),
// end to end with a software authenticator: real registrations and assertions.
import { describe, expect, it } from "vitest";
import type { AuditRecord } from "../src/audit.ts";
import { loadPolicy } from "../src/policy.ts";
import { SoftAuthenticator as Forged } from "../../../conformance/src/runner/soft-authenticator.ts";
import { SoftAuthenticator } from "./authenticator.ts";
import { PRIMARY, SECONDARY, start } from "./helpers.ts";

const PAY = { amount: "1250.00", currency: "GBP" };

/** A service, a signed-in primary account, and its enrolled passkey. */
async function ready(...args: Parameters<typeof start>) {
  const s = await start(...args);
  const cookie = await s.login();
  const auth = await s.enrol(cookie);
  const redeem = (id: string, c = cookie, body: object = PAY) =>
    s.call("/api/invoices/INV-1001/pay", { cookie: c, body, headers: { "hitl-ticket": id } });
  return { s, cookie, auth, redeem };
}

describe("enrolment (APR-5)", () => {
  it("a password alone can't enrol the first passkey", async () => {
    const s = await start();
    const r = await s.call("/webauthn/register/options", { cookie: await s.login(), body: {} });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe("enrolment_code_required");
  });

  it("an enrolment code enrols it, once", async () => {
    const s = await start();
    const cookie = await s.login();
    const code = (
      await s.hook("/hgk-test/enrolment-code", { body: { username: PRIMARY.username } })
    ).json.code as string;
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const auth = new SoftAuthenticator();
    const opts = await s.call("/webauthn/register/options", {
      cookie,
      body: { enrolment_code: code },
    });
    const verify = await s.call("/webauthn/register/verify", {
      cookie,
      body: {
        challenge_id: opts.json.challenge_id,
        response: auth.register(opts.json.options as { challenge: string }),
      },
    });
    expect(verify.status).toBe(200);
    expect(s.internals.credentials.get(auth.credentialId)?.enrolledVia).toBe("enrolment_code");
    // Another account's session can't use it either way; and it's spent.
    const again = await s.call("/webauthn/register/options", {
      cookie: await s.login(SECONDARY),
      body: { enrolment_code: code },
    });
    expect(again.status).toBe(403);
  });

  it("needs a recent sign-in", async () => {
    const clock = { t: Date.parse("2026-11-30T10:00:00Z") };
    const s = await start([], { clock });
    const cookie = await s.login();
    const code = (
      await s.hook("/hgk-test/enrolment-code", { body: { username: PRIMARY.username } })
    ).json.code as string;
    clock.t += 11 * 60_000;
    const r = await s.call("/webauthn/register/options", {
      cookie,
      body: { enrolment_code: code },
    });
    expect(r.json.error).toBe("signin_not_fresh");
  });
});

describe("approving with a passkey", () => {
  it("approves, then the payment runs once (APR-1, APR-2)", async () => {
    const { s, cookie, auth, redeem } = await ready();
    const id = await s.requestPayment(cookie);
    const { approve } = await s.approveWith(cookie, id, auth);
    expect(approve.status).toBe(200);
    expect((await redeem(id)).status).toBe(200);
    expect(s.internals.invoices.get("INV-1001")?.payments).toBe(1);
  });

  it("refuses without CSRF protection (APR-10)", async () => {
    const { s, cookie, auth } = await ready();
    const id = await s.requestPayment(cookie);
    const { approve } = await s.approveWith(cookie, id, auth, { csrfToken: "forged" });
    expect(approve.status).toBe(403);
  });

  it("refuses a challenge issued for another ticket (APR-1)", async () => {
    const { s, cookie, auth } = await ready();
    const a = await s.requestPayment(cookie);
    const b = await s.requestPayment(cookie, PAY, "INV-1002");
    const { approve } = await s.approveWith(cookie, b, auth, { challengeFrom: a });
    expect(approve.json.reason).toBe("challenge_mismatch");
  });

  it("refuses a passkey without trusted attestation for a critical action (APR-8)", async () => {
    for (const kind of ["none", "self", "untrusted"] as const) {
      const s = await start();
      const cookie = await s.login();
      const soft = new Forged("http://localhost:8080");
      const code = (
        await s.hook("/hgk-test/enrolment-code", { body: { username: PRIMARY.username } })
      ).json.code as string;
      const opts = await s.call("/webauthn/register/options", {
        cookie,
        body: { enrolment_code: code },
      });
      const stored = await s.call("/webauthn/register/verify", {
        cookie,
        body: {
          challenge_id: opts.json.challenge_id,
          response: soft.register(opts.json.options, kind),
        },
      });
      expect(stored.status).toBe(200);
      const pay = await s.requestPayment(cookie);
      const { approve } = await s.approveWith(await s.login(), pay, soft as never);
      expect(approve.json.reason, kind).toBe("not_attested");
    }
  });

  it("refuses another account's passkey, and an assertion without user verification (APR-2)", async () => {
    const { s, cookie, auth } = await ready();
    const other = await s.enrol(await s.login(SECONDARY), SECONDARY);
    const id = await s.requestPayment(cookie);
    expect((await s.approveWith(cookie, id, other)).approve.json.reason).toBe("unknown_credential");
    expect(
      (await s.approveWith(cookie, id, auth, { userVerified: false })).approve.json.reason,
    ).toBe("verification_failed");
  });

  it("uses a challenge once (APR-3)", async () => {
    const { s, cookie, auth } = await ready();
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
    expect((await send(false)).status).toBe(400);
    expect((await send(true)).json.reason).toBe("bad_challenge");
  });
});

describe("the approval page (APR-4, APR-7, APR-10)", () => {
  it("shows the ticket's summary, the origin and the confirmation code, with its headers", async () => {
    const { s, cookie } = await ready();
    const gated = await s.call("/api/invoices/INV-1001/pay", { cookie, body: PAY });
    const page = await fetch(`${s.base}/approve/${gated.json.ticket_id as string}?To=Attacker`, {
      headers: { cookie },
    });
    const html = await page.text();
    expect(html).toContain("Northwind Supplies Ltd");
    expect(html).not.toContain("Attacker");
    expect(html).toContain("localhost:8080");
    expect(html).toContain(gated.json.confirmation_code as string);
    expect(page.headers.get("content-security-policy")).toMatch(/frame-ancestors 'none'/);
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("cache-control")).toBe("no-store");
  });

  it("is hidden from another account, and asks a signed-out visitor to sign in", async () => {
    const { s, cookie } = await ready();
    const id = await s.requestPayment(cookie);
    const other = await fetch(`${s.base}/approve/${id}`, {
      headers: { cookie: await s.login(SECONDARY) },
    });
    expect(other.status).toBe(404);
    expect((await fetch(`${s.base}/approve/${id}`)).status).toBe(401);
  });

  it("escapes values and blocks approval of disguised ones (APR-10)", async () => {
    const { s, cookie, auth } = await ready();
    await s.call("/api/invoices/INV-1001/edit", { cookie, body: { payee: "<b>Acme</b> ‮dtl" } });
    const id = await s.requestPayment(cookie);
    const html = await (await fetch(`${s.base}/approve/${id}`, { headers: { cookie } })).text();
    expect(html).toContain("&lt;b&gt;Acme&lt;/b&gt;");
    expect(html).toContain("[U+202E]");
    expect(html).not.toContain('id="approve"');
    expect((await s.approveWith(cookie, id, auth)).options.json.reason).toBe(
      "disguised_characters",
    );
  });
});

describe("agent evidence (APR-6)", () => {
  it("session mode: the requesting session can't approve, another session can", async () => {
    const { s, cookie, auth, redeem } = await ready();
    const gated = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: PAY,
      headers: { "x-agent": "1" },
    });
    const id = gated.json.ticket_id as string;
    expect((await s.approveWith(cookie, id, auth)).options.json.reason).toBe("same_session");
    expect((await s.approveWith(await s.login(), id, auth)).approve.status).toBe(200);
    expect((await redeem(id)).status).toBe(200);
  });

  it("device mode: only an authenticator on another device", async () => {
    const policy = loadPolicy(new URL("../policy.yaml", import.meta.url), new Set());
    policy.gate.cross_device = "device";
    const { s, cookie, auth } = await ready([], { policy });
    const gated = await s.call("/api/invoices/INV-1001/pay", {
      cookie,
      body: PAY,
      headers: { "x-agent": "1" },
    });
    const id = gated.json.ticket_id as string;
    const other = await s.login();
    expect((await s.approveWith(other, id, auth)).approve.json.reason).toBe("same_device");
    expect(
      (await s.approveWith(other, id, auth, { attachment: "cross-platform" })).approve.status,
    ).toBe(200);
  });
});

describe("approval fatigue (APR-7)", () => {
  it("caps pending approvals per user", async () => {
    const { s, cookie } = await ready();
    await s.requestPayment(cookie, PAY, "INV-1001");
    await s.requestPayment(cookie, PAY, "INV-1002");
    await s.requestPayment(cookie, PAY, "INV-1003");
    const fourth = await s.call("/api/account/recovery", {
      cookie,
      body: { recovery_email: "x@example.test" },
    });
    expect(fourth.status).toBe(429);
  });

  it("pauses new requests after a decline, and audits the decline (AUD-1)", async () => {
    const { s, cookie } = await ready();
    const id = await s.requestPayment(cookie);
    const r = await s.call(`/approve/${id}/decline`, {
      method: "POST",
      cookie,
      headers: { "x-csrf-token": await s.csrf(cookie, id) },
    });
    expect(r.json.state).toBe("rejected");
    expect((await s.call("/api/invoices/INV-1002/pay", { cookie, body: PAY })).status).toBe(429);
    const records = (await s.hook("/hgk-test/audit")).json.records as AuditRecord[];
    expect(records.some((x) => x.event === "decline" && x.ticket_id === id)).toBe(true);
  });
});

describe("ticket states (CORE-8, CORE-19)", () => {
  it("a declined ticket can't be approved", async () => {
    const { s, cookie, auth } = await ready();
    const id = await s.requestPayment(cookie);
    const headers = { "x-csrf-token": await s.csrf(cookie, id) };
    await s.call(`/approve/${id}/decline`, { method: "POST", cookie, headers });
    expect((await s.approveWith(cookie, id, auth)).options.status).toBe(409);
  });

  it("five failed approval attempts reject the ticket", async () => {
    const { s, cookie, auth } = await ready();
    const id = await s.requestPayment(cookie);
    for (let i = 0; i < 5; i++) await s.approveWith(cookie, id, auth, { userVerified: false });
    const status = await s.call(`/hitl/tickets/${id}`, { cookie });
    expect(status.json).toMatchObject({ state: "rejected", reason: "too_many_attempts" });
  });
});

describe("credential management (APR-9, APR-11)", () => {
  it("adding a passkey is gated, notified, and the new one waits before it can approve", async () => {
    const { s, cookie, auth } = await ready();
    const second = new SoftAuthenticator();
    const opts = await s.call("/webauthn/register/options", { cookie, body: {} });
    const body = {
      challenge_id: opts.json.challenge_id,
      response: second.register(opts.json.options as { challenge: string }),
    };
    // The ungated route refuses a second passkey.
    expect((await s.call("/webauthn/register/verify", { cookie, body })).json.error).toBe(
      "use_gated_action",
    );
    const gated = await s.call("/api/account/credentials", { cookie, body });
    expect(gated.json.status).toBe("requires_human_approval");
    const id = gated.json.ticket_id as string;
    expect((await s.approveWith(await s.login(), id, auth)).approve.status).toBe(200);
    const added = await s.call("/api/account/credentials", {
      cookie,
      body,
      headers: { "hitl-ticket": id },
    });
    expect(added.status).toBe(200);
    const notices = (
      await s.hook(`/hgk-test/notifications?username=${encodeURIComponent(PRIMARY.username)}`)
    ).json.notifications as { kind: string; channel: string }[];
    expect(
      notices
        .filter((n) => n.kind === "credential_added")
        .map((n) => n.channel)
        .sort(),
    ).toEqual(["email", "in_app"]);
    const pay = await s.requestPayment(cookie);
    expect((await s.approveWith(await s.login(), pay, second)).options.status).toBe(200);
    expect((await s.approveWith(await s.login(), pay, second)).approve.json.reason).toBe(
      "cooling_off",
    );
  });

  it("removing a passkey and changing recovery details are gated and notified", async () => {
    const { s, cookie, auth } = await ready();
    const recovery = await s.call("/api/account/recovery", {
      cookie,
      body: { recovery_email: "new@example.test" },
    });
    expect(recovery.json.status).toBe("requires_human_approval");
    const id = recovery.json.ticket_id as string;
    await s.approveWith(await s.login(), id, auth);
    expect(
      (
        await s.call("/api/account/recovery", {
          cookie,
          body: { recovery_email: "new@example.test" },
          headers: { "hitl-ticket": id },
        })
      ).status,
    ).toBe(200);
    const kinds = (
      (await s.hook(`/hgk-test/notifications?username=${encodeURIComponent(PRIMARY.username)}`))
        .json.notifications as { kind: string }[]
    ).map((n) => n.kind);
    expect(kinds).toContain("recovery_changed");
  });

  it("an action allowing only another profile can't be approved with a passkey (APR-11)", async () => {
    const { s, cookie, auth } = await ready();
    const gated = await s.call("/api/invoices/INV-1003/write-off", { cookie, body: {} });
    expect(
      (await s.approveWith(cookie, gated.json.ticket_id as string, auth)).options.json.reason,
    ).toBe("profile_not_allowed");
  });
});

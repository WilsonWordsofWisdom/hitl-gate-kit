// No request text is reflected in any error response. Sends a marker through every
// input (path, query, headers, body, sign-in form, ticket header) into each kind of
// error the service returns, and checks the marker never comes back.
import { describe, expect, it } from "vitest";
import { start } from "./helpers.ts";

const M = "zq<script>alert(1)</script>zq";
const ENC = encodeURIComponent(M);

describe("error responses never reflect the request", () => {
  it("across every error path", async () => {
    const s = await start([], { ticketsPerMinute: 1 });
    const cookie = await s.login();
    const responses = await Promise.all([
      // 401: no session, and a bad sign-in
      s.call(`/api/invoices/${ENC}?q=${ENC}`, { headers: { "x-agent": M } }),
      fetch(`${s.base}/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: M, password: M }),
      }).then(async (r) => ({ status: r.status, headers: r.headers, text: await r.text() })),
      // 404: unknown resource, unknown route, unknown ticket status, hooks without a key
      s.call(`/api/invoices/${ENC}/pay`, { cookie, body: { amount: M } }),
      s.call(`/${ENC}`, { cookie }),
      s.call(`/hitl/tickets/${ENC}`, { cookie }),
      s.call(`/hgk-test/${ENC}`, { headers: { "hgk-test-key": M } }),
      // 400: duplicate member names, a non-finite number, conflicting ticket headers
      s.call(`/api/invoices/INV-1001/pay?${ENC}=${ENC}`, {
        cookie,
        body: `{"${M}":1,"${M}":2}`,
      }),
      s.call("/api/invoices/INV-1001/pay", { cookie, body: `{"${M}":1e999}` }),
      s.call("/api/invoices/INV-1001/pay", {
        cookie,
        body: { amount: M },
        headers: { "hitl-ticket": M, "x-hitl-ticket": `${M}2` },
      }),
      // 403: denied (unlisted action)
      s.call("/api/invoices/INV-1001/archive", { cookie, body: { note: M } }),
      // 404 ticket_invalid: an unknown ticket
      s.call("/api/invoices/INV-1001/pay", {
        cookie,
        body: { amount: M },
        headers: { "hitl-ticket": M },
      }),
    ]);
    // 403 gated, then 429 rate_limited (limit 1 per minute)
    responses.push(await s.call("/api/invoices/INV-1002/pay", { cookie, body: { amount: M } }));
    responses.push(
      await s.call("/api/invoices/INV-1002/pay", { cookie, body: { amount: `${M}2` } }),
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses).toEqual(expect.arrayContaining([400, 401, 403, 404, 429]));
    for (const r of responses) {
      const text = "text" in r ? r.text : JSON.stringify(r.json);
      expect(text).not.toContain("zq");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });
});

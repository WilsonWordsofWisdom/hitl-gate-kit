// Evidence (K3-e2): exchanges recorded per test, with secrets redacted.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KEEP_FIRST, REDACTED, Redactor, record, recording } from "../src/runner/evidence.ts";
import { Client } from "../src/runner/http.ts";

const SECRET = "hunter2-password";
const r = new Redactor([SECRET, "abc"], ["pass_word"]);

describe("Redactor", () => {
  it("redacts secret headers, whatever their case", () => {
    expect(
      r.headers({
        Authorization: "Bearer x",
        Cookie: "sid=1",
        "HGK-Test-Key": "k",
        "HITL-Ticket": "t",
        "X-HITL-Ticket": "t",
        "Content-Type": "application/json",
      }),
    ).toEqual({
      authorization: REDACTED,
      cookie: REDACTED,
      "hgk-test-key": REDACTED,
      "hitl-ticket": REDACTED,
      "x-hitl-ticket": REDACTED,
      "content-type": "application/json",
    });
    const h = new Headers([
      ["set-cookie", "sid=1"],
      ["x-other", `has ${SECRET}`],
    ]);
    expect(r.headers(h)).toEqual({ "set-cookie": REDACTED, "x-other": `has ${REDACTED}` });
  });

  it("redacts secret JSON fields at any depth", () => {
    const body = JSON.stringify({
      enrolment_code: "123456",
      code: "654321",
      nested: [{ access_token: "t", response: { signature: "s" }, amount: "1250.00" }],
      csrf_token: "c",
      status: "requires_human_approval",
    });
    expect(JSON.parse(r.body(body))).toEqual({
      enrolment_code: REDACTED,
      code: REDACTED,
      nested: [{ access_token: REDACTED, response: REDACTED, amount: "1250.00" }],
      csrf_token: REDACTED,
      status: "requires_human_approval",
    });
  });

  it("redacts form fields, including the configured password field", () => {
    expect(r.body("email=a%40b.test&pass_word=x", "application/x-www-form-urlencoded")).toBe(
      `email=a@b.test&pass_word=${REDACTED}`,
    );
  });

  it("removes known secret values and JWTs anywhere, ignoring very short values", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.sig_nature";
    expect(r.text(`<p>${SECRET}</p> ${jwt} abc`)).toBe(`<p>${REDACTED}</p> ${REDACTED} abc`);
  });

  it("truncates long bodies", () => {
    const out = r.body("x".repeat(2500));
    expect(out).toMatch(/^x{2000}… \[500 more characters\]$/);
  });
});

describe("recording", () => {
  const ex = (i: number) => ({
    method: "GET",
    url: new URL(`http://t.test/${i}`),
    requestHeaders: {},
    status: 200,
    responseHeaders: {},
    responseBody: "",
    start: Date.now(),
  });

  it("keeps the first and last exchanges and counts the rest", async () => {
    const { evidence } = await recording(r, () => {
      for (let i = 0; i < 30; i++) record(ex(i));
      return Promise.resolve();
    });
    expect(evidence.omitted).toBe(20);
    expect(evidence.exchanges.map((e) => e.url)).toEqual([
      ...Array.from({ length: KEEP_FIRST }, (_, i) => `/${i}`),
      "/28",
      "/29",
    ]);
  });

  it("keeps concurrent recordings apart, and ignores exchanges outside one", async () => {
    record(ex(99));
    const tick = () => new Promise((res) => setTimeout(res, 1));
    const [a, b] = await Promise.all([
      recording(r, async () => {
        record(ex(1));
        await tick();
        record(ex(2));
      }),
      recording(r, async () => {
        await tick();
        record(ex(3));
      }),
    ]);
    expect(a.evidence.exchanges.map((e) => e.url)).toEqual(["/1", "/2"]);
    expect(b.evidence.exchanges.map((e) => e.url)).toEqual(["/3"]);
  });

  it("returns the error a test throws, with the evidence so far", async () => {
    const out = await recording(r, () => {
      record(ex(1));
      return Promise.reject(new Error("boom"));
    });
    expect((out.error as Error).message).toBe("boom");
    expect(out.evidence.exchanges).toHaveLength(1);
  });
});

describe("the HTTP client's evidence", () => {
  const server = createServer((req, res) => {
    res.setHeader("set-cookie", "sid=s3cret; HttpOnly");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ code: "999999", echoed: SECRET }));
  });
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((res) => server.close(() => res())));

  it("records sign-in and requests with nothing secret left", async () => {
    const c = new Client(base, { authorization: "Bearer tok" });
    const { evidence } = await recording(r, async () => {
      await c.signIn("/login", { email: "a@b.test", password: SECRET });
      await c.send("/api/x?y=1", { body: { password: SECRET }, headers: { "HITL-Ticket": "t1" } });
    });
    const [signIn, send] = evidence.exchanges;
    expect(signIn?.request.body).toBe(`email=a@b.test&password=${REDACTED}`);
    expect(send).toMatchObject({
      method: "POST",
      url: "/api/x?y=1",
      status: 200,
      request: {
        headers: { authorization: REDACTED, cookie: REDACTED, "hitl-ticket": REDACTED },
        body: JSON.stringify({ password: REDACTED }),
      },
      response: { headers: { "set-cookie": REDACTED } },
    });
    const all = JSON.stringify(evidence);
    for (const s of [SECRET, "s3cret", "999999", "tok", "t1"]) expect(all).not.toContain(s);
  });
});

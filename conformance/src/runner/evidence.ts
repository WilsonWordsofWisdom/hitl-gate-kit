// Evidence for the report (design.md section 1): each HTTP exchange the suite makes
// during a test, with secrets replaced by [redacted]. Requests are collected per test
// through AsyncLocalStorage, so nothing has to pass a recorder around. The browser's own
// requests on the approval page (the approver driver) aren't recorded.
import { AsyncLocalStorage } from "node:async_hooks";

export interface Exchange {
  method: string;
  /** Path and query, on the target's origin. */
  url: string;
  request: { headers: Record<string, string>; body?: string };
  status: number;
  response: { headers: Record<string, string>; body: string };
  ms: number;
}

export interface Evidence {
  exchanges: Exchange[];
  /** Exchanges left out between the first and last ones kept. */
  omitted: number;
}

export const REDACTED = "[redacted]";
/** The report shows the omitted count after this many exchanges. */
export const KEEP_FIRST = 8;
const KEEP_LAST = 2;
const MAX_BODY = 2000;

/** Headers whose values are always secret: credentials, sessions, tickets, the test key. */
const SECRET_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "hgk-test-key",
  "hitl-ticket",
  "x-hitl-ticket",
]);
/** Body fields whose values are secret: passwords, codes, tokens, WebAuthn responses. */
const SECRET_FIELDS =
  /^(password|passwd|code|enrolment_code|enrollment_code|.*token|.*secret|csrf.*|assertion|response|registration|signature|authenticatordata|clientdatajson|attestationobject)$/i;
const JWT = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g;

export class Redactor {
  private readonly values: string[];
  private readonly fields: RegExp[];

  /** `values`: secrets to remove wherever they appear; `fields`: extra secret field names. */
  constructor(values: string[], fields: string[] = []) {
    // Longest first, so a secret containing another is removed whole.
    this.values = [...new Set(values.filter((v) => v.length >= 4))].sort(
      (a, b) => b.length - a.length,
    );
    this.fields = [
      SECRET_FIELDS,
      ...fields.map((f) => new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")),
    ];
  }

  private secretField = (name: string) => this.fields.some((f) => f.test(name));

  /** Removes known secret values and anything shaped like a JWT. */
  text(s: string): string {
    let out = s;
    for (const v of this.values) out = out.replaceAll(v, REDACTED);
    return out.replace(JWT, REDACTED);
  }

  headers(h: Headers | Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    const entries = h instanceof Headers ? [...h] : Object.entries(h);
    for (const [k, v] of entries) {
      const name = k.toLowerCase();
      out[name] = SECRET_HEADERS.has(name) ? REDACTED : this.text(v);
    }
    // Headers joins Set-Cookie lines; it's secret either way.
    if (h instanceof Headers && h.getSetCookie().length) out["set-cookie"] = REDACTED;
    return out;
  }

  /** A JSON or form body with secret fields replaced, then truncated. */
  body(raw: string, contentType = ""): string {
    let out = raw;
    if (contentType.includes("x-www-form-urlencoded")) {
      const form = new URLSearchParams(raw);
      for (const k of [...form.keys()]) if (this.secretField(k)) form.set(k, REDACTED);
      out = decodeURIComponent(form.toString().replaceAll("+", " "));
    } else {
      try {
        out = JSON.stringify(this.json(JSON.parse(raw) as unknown));
      } catch {
        // not JSON: only value redaction applies
      }
    }
    out = this.text(out);
    return out.length > MAX_BODY
      ? `${out.slice(0, MAX_BODY)}… [${out.length - MAX_BODY} more characters]`
      : out;
  }

  private json(v: unknown): unknown {
    if (Array.isArray(v)) return v.map((x) => this.json(x));
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, this.secretField(k) ? REDACTED : this.json(x)]),
      );
    return v;
  }
}

interface Recording {
  redactor: Redactor;
  exchanges: Exchange[];
  total: number;
}

const current = new AsyncLocalStorage<Recording>();

/** Runs a test, collecting the exchanges it makes. */
export async function recording<T>(
  redactor: Redactor,
  fn: () => Promise<T>,
): Promise<{ value?: T; error?: unknown; evidence: Evidence }> {
  const rec: Recording = { redactor, exchanges: [], total: 0 };
  let value: T | undefined;
  let error: unknown;
  let threw = false;
  try {
    value = await current.run(rec, fn);
  } catch (err) {
    threw = true;
    error = err;
  }
  const evidence = { exchanges: rec.exchanges, omitted: rec.total - rec.exchanges.length };
  return threw ? { error, evidence } : { ...(value === undefined ? {} : { value }), evidence };
}

/** Records one exchange, if a test is being recorded. Keeps the first and last few. */
export function record(e: {
  method: string;
  url: URL;
  requestHeaders: Record<string, string>;
  requestBody?: string;
  status: number;
  responseHeaders: Headers | Record<string, string>;
  responseBody: string;
  start: number;
}): void {
  const rec = current.getStore();
  if (!rec) return;
  const r = rec.redactor;
  const lower = Object.fromEntries(
    Object.entries(e.requestHeaders).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const resHeaders = r.headers(e.responseHeaders);
  const exchange: Exchange = {
    method: e.method,
    url: r.text(`${e.url.pathname}${e.url.search}`),
    request: {
      headers: r.headers(lower),
      ...(e.requestBody !== undefined
        ? { body: r.body(e.requestBody, lower["content-type"] ?? "") }
        : {}),
    },
    status: e.status,
    response: {
      headers: resHeaders,
      body: r.body(e.responseBody, resHeaders["content-type"] ?? ""),
    },
    ms: Date.now() - e.start,
  };
  rec.total += 1;
  if (rec.exchanges.length < KEEP_FIRST + KEEP_LAST) {
    rec.exchanges.push(exchange);
  } else {
    // Drop the oldest of the "last" ones: the first KEEP_FIRST stay.
    rec.exchanges.splice(KEEP_FIRST, 1);
    rec.exchanges.push(exchange);
  }
}

// An HTTP client for one requester: the target's origin and a cookie jar, so each
// test account keeps its own signed-in session. Black-box: only HTTP. Each exchange
// is recorded, redacted, as evidence for the test that made it.
import { record } from "./evidence.ts";

export interface Reply {
  status: number;
  headers: Headers;
  text: string;
  /** The body parsed as JSON, or null if it isn't JSON. */
  json: Record<string, unknown> | null;
}

export interface Send {
  method?: string;
  body?: object | string;
  headers?: Record<string, string>;
}

/** The same on every request, so a session never looks handed over to another client (the
 *  requests the suite sends with `http.request` would otherwise carry none). */
export const USER_AGENT = "hgk-conformance";

/** The CSRF setting a session client applies (config: csrf), and the paths it leaves alone. */
export interface CsrfPolicy {
  header: string;
  page: string;
  meta: string;
  /** Path prefixes of the approval endpoints: they have their own token and rules (APR-10). */
  skip: string[];
}

export class Client {
  readonly base: string;
  readonly cookies = new Map<string, string>();
  private readonly defaults: Record<string, string>;
  private readonly csrf: CsrfPolicy | undefined;
  /** True for a client that authenticates with a bearer token, not a signed-in session. */
  readonly bearer: boolean;

  /** `defaults` are headers sent with every request, for example a bearer token. */
  constructor(base: string, defaults: Record<string, string> = {}, csrf?: CsrfPolicy) {
    this.base = base;
    this.defaults = defaults;
    this.csrf = csrf;
    this.bearer = /^Bearer /i.test(defaults.authorization ?? "");
  }

  async send(path: string, init: Send = {}): Promise<Reply> {
    const body =
      init.body === undefined
        ? undefined
        : typeof init.body === "string"
          ? init.body
          : JSON.stringify(init.body);
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const url = new URL(path, this.base);
    const method = init.method ?? (body === undefined ? "GET" : "POST");
    const csrf = await this.csrfHeader(url, method, init.headers);
    const headers = {
      "user-agent": USER_AGENT,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      // A browser always sends its page's origin on a state-changing request, and services
      // that sign sessions with cookies commonly refuse one without it.
      ...(method !== "GET" && method !== "HEAD" ? { origin: new URL(this.base).origin } : {}),
      ...(cookie ? { cookie } : {}),
      ...this.defaults,
      ...csrf,
      ...init.headers,
    };
    const start = Date.now();
    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      redirect: "manual",
    });
    this.keepCookies(res.headers);
    const text = await res.text();
    record({
      method,
      url,
      requestHeaders: headers,
      ...(body !== undefined ? { requestBody: body } : {}),
      status: res.status,
      responseHeaders: res.headers,
      responseBody: text,
      start,
    });
    let json: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        json = parsed as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  /** Signs in by posting the sign-in form; true if a session cookie came back. */
  async signIn(path: string, fields: Record<string, string>): Promise<boolean> {
    const before = this.cookies.size;
    const url = new URL(path, this.base);
    const headers = {
      "user-agent": USER_AGENT,
      "content-type": "application/x-www-form-urlencoded",
      origin: new URL(this.base).origin, // as a browser's sign-in form would send
    };
    const body = new URLSearchParams(fields).toString();
    const start = Date.now();
    const res = await fetch(url, { method: "POST", headers, body, redirect: "manual" });
    this.keepCookies(res.headers);
    const text = await res.text();
    record({
      method: "POST",
      url,
      requestHeaders: headers,
      requestBody: body,
      status: res.status,
      responseHeaders: res.headers,
      responseBody: text,
      start,
    });
    return res.status < 400 && this.cookies.size > before;
  }

  private readonly csrfTokens = new Map<string, string>();

  /** The token header for a state-changing request from a signed-in session, if the service
   *  needs one and the request neither carries it already nor goes to an approval endpoint. */
  async csrfHeader(
    url: URL,
    method: string,
    sent: Record<string, string> = {},
  ): Promise<Record<string, string>> {
    const c = this.csrf;
    if (!c || this.bearer || method === "GET" || method === "HEAD" || this.cookies.size === 0)
      return {};
    if (c.skip.some((p) => url.pathname.startsWith(p))) return {};
    if (Object.keys(sent).some((h) => h.toLowerCase() === c.header.toLowerCase())) return {};
    const token = await this.csrfToken(c.page, c.meta);
    return token ? { [c.header]: token } : {};
  }

  /** The CSRF token for this session: read from the configured page's <meta> tag, and kept for
   *  as long as the session's cookies are unchanged. Null if the page has no such tag. */
  async csrfToken(page: string, meta: string): Promise<string | null> {
    const key = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const known = this.csrfTokens.get(key);
    if (known) return known;
    const token = csrfFromHtml((await this.send(page)).text, meta);
    if (token) this.csrfTokens.set(key, token);
    return token;
  }

  private keepCookies(headers: Headers) {
    for (const line of headers.getSetCookie()) {
      const [pair] = line.split(";");
      const eq = pair?.indexOf("=") ?? -1;
      if (pair && eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
}

/** The content of the <meta name="..."> tag, whichever order its attributes are in. */
export function csrfFromHtml(html: string, name: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attr = (n: string) =>
      new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
        .exec(tag)
        ?.slice(1)
        .find(Boolean) ?? null;
    if (attr("name") === name) return attr("content");
  }
  return null;
}

/** The policy for a config's session clients, or undefined when the service needs no token. */
export function csrfPolicy(config: {
  csrf?: { header?: string; page: string; meta?: string };
  approver: { endpoints?: { options?: string; approve?: string; decline?: string } };
}): CsrfPolicy | undefined {
  const c = config.csrf;
  if (!c) return undefined;
  const skip = Object.values(config.approver.endpoints ?? {})
    .map((p) => p.split("{")[0] ?? "")
    .filter((p) => p.length > 1);
  return {
    header: c.header ?? "X-CSRF-Token",
    page: c.page,
    meta: c.meta ?? "csrf-token",
    skip: [...new Set(skip)],
  };
}

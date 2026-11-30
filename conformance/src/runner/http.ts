// An HTTP client for one requester: the target's origin and a cookie jar, so each
// test account keeps its own signed-in session. Black-box: only HTTP.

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

export class Client {
  readonly base: string;
  readonly cookies = new Map<string, string>();
  private readonly defaults: Record<string, string>;

  /** `defaults` are headers sent with every request, for example a bearer token. */
  constructor(base: string, defaults: Record<string, string> = {}) {
    this.base = base;
    this.defaults = defaults;
  }

  async send(path: string, init: Send = {}): Promise<Reply> {
    const body =
      init.body === undefined
        ? undefined
        : typeof init.body === "string"
          ? init.body
          : JSON.stringify(init.body);
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(new URL(path, this.base), {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(cookie ? { cookie } : {}),
        ...this.defaults,
        ...init.headers,
      },
      ...(body !== undefined ? { body } : {}),
      redirect: "manual",
    });
    this.keepCookies(res.headers);
    const text = await res.text();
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
    const res = await fetch(new URL(path, this.base), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
      redirect: "manual",
    });
    this.keepCookies(res.headers);
    await res.arrayBuffer();
    return res.status < 400 && this.cookies.size > before;
  }

  private keepCookies(headers: Headers) {
    for (const line of headers.getSetCookie()) {
      const [pair] = line.split(";");
      const eq = pair?.indexOf("=") ?? -1;
      if (pair && eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
}

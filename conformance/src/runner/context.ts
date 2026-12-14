// What every test gets: the config, a signed-in client per test account (each its
// own requester session), the test-mode hooks, the approver driver, and helpers.
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { GatedAction, HgkConfig, RequestSpec } from "../config/load.ts";
import type { AccountCredentials, Driver } from "../drivers/driver.ts";
import { record } from "./evidence.ts";
import { Client, USER_AGENT, type Reply, type Send } from "./http.ts";

export class TestFailure extends Error {}
export class TestSkipped extends Error {}
/** The requirement doesn't apply to this service (a feature it doesn't offer). */
export class TestNotApplicable extends Error {}

export const fail = (reason: string): never => {
  throw new TestFailure(reason);
};
export const skip = (reason: string): never => {
  throw new TestSkipped(reason);
};
export const notApplicable = (reason: string): never => {
  throw new TestNotApplicable(reason);
};

export interface AuditRecord {
  seq: number;
  event: string;
  actor_class?: string | null;
  [field: string]: unknown;
}

type RequestInit = { body?: object | string; headers?: Record<string, string>; query?: string };

export interface Context {
  config: HgkConfig;
  driver: Driver;
  env: NodeJS.ProcessEnv;
  accounts: { primary: AccountCredentials; secondary: AccountCredentials };
  as: { primary: Client; secondary: Client };
  hook(path: string, init?: Send): Promise<Reply>;
  gatedStatus: number;
  /** The first gated action, or the first critical one. */
  action(critical?: boolean): GatedAction;
  /** Sends a gated action as a requester; query and extra headers are optional. */
  request(action: GatedAction, by?: Client, init?: RequestInit): Promise<Reply>;
  /** Sends a configured request (alternate path, state change, unlisted action). */
  send(spec: RequestSpec, action: GatedAction | null, by?: Client, marker?: string): Promise<Reply>;
  /** Sends a gated action and fails the test unless it gets the gated response. */
  gate(action: GatedAction, by?: Client, init?: RequestInit): Promise<Reply>;
  /** Retries a gated action with a ticket in the HITL-Ticket header. */
  redeem(action: GatedAction, ticketId: string, by?: Client, init?: RequestInit): Promise<Reply>;
  /** Approves the ticket in a gated response through the driver, then waits until the requester sees it approved. */
  approve(gated: Reply, by?: Client, account?: AccountCredentials): Promise<void>;
  /** A new, separately signed-in session for an account. */
  newSession(account?: AccountCredentials): Promise<Client>;
  /** A client that sends a bearer token from the named environment variable. */
  bearer(envName: string): Client;
  /** Audit records written after a sequence number (HGK-Audit export hook). */
  audit(after?: number): Promise<AuditRecord[]>;
  /** A raw request with any headers, including Host (fetch can't set it). */
  raw(path: string, method: string, headers: Record<string, string>, body?: string): Promise<Reply>;
}

const isGated = (r: Reply, status: number) =>
  r.status === status && r.json?.status === "requires_human_approval";

export function makeContext(
  config: HgkConfig,
  driver: Driver,
  accounts: Context["accounts"],
  as: Context["as"],
  testKey: string,
  env: NodeJS.ProcessEnv = process.env,
): Context {
  const hooks = new Client(config.target.base_url);
  const fill = (p: string, a: GatedAction | null) =>
    p.replace("{resource_id}", encodeURIComponent(a?.resource_id ?? ""));
  const gatedStatus = config.gate.status ?? 403;

  const ctx: Context = {
    config,
    driver,
    env,
    accounts,
    as,
    gatedStatus,
    hook: (p, init = {}) =>
      hooks.send(p, { ...init, headers: { ...init.headers, "hgk-test-key": testKey } }),
    action(critical = false) {
      const a = critical ? config.gated_actions.find((x) => x.critical) : config.gated_actions[0];
      return (
        a ?? skip(critical ? "No gated action is marked critical" : "No gated action configured")
      );
    },
    request: (action, by = as.primary, init = {}) =>
      by.send(`${fill(action.path, action)}${init.query ? `?${init.query}` : ""}`, {
        method: action.method,
        body: init.body ?? action.body ?? {},
        ...(init.headers ? { headers: init.headers } : {}),
      }),
    send(spec, action, by = as.primary, marker) {
      let body: object | undefined = spec.body;
      if (body && marker)
        body = JSON.parse(JSON.stringify(body).replaceAll("{marker}", marker)) as object;
      return by.send(fill(spec.path, action), {
        method: spec.method,
        ...(body !== undefined || spec.method !== "GET" ? { body: body ?? {} } : {}),
      });
    },
    async gate(action, by = as.primary, init = {}) {
      const r = await ctx.request(action, by, init);
      if (!isGated(r, gatedStatus)) {
        fail(
          `${action.name}: expected the gated response (${gatedStatus}), got ${r.status} ${JSON.stringify(r.json?.status ?? r.json?.error ?? null)}`,
        );
      }
      return r;
    },
    redeem: (action, ticketId, by = as.primary, init = {}) =>
      ctx.request(action, by, { ...init, headers: { ...init.headers, "HITL-Ticket": ticketId } }),
    async approve(gated, by = as.primary, account = accounts.primary) {
      const continueUrl = gated.json?.continue_url;
      const poll = (gated.json?.resume as { poll?: string } | undefined)?.poll;
      if (typeof continueUrl !== "string" || typeof poll !== "string") {
        fail("The gated response has no continue_url or resume.poll");
      }
      await driver.approve(account, continueUrl as string);
      const deadline =
        Date.now() +
        (config.approver.driver === "manual"
          ? (config.approver.manual_timeout_seconds ?? 300) * 1000
          : 15_000);
      while (Date.now() < deadline) {
        const status = await by.send(poll as string);
        if (status.json?.state === "approved") return;
        if (status.json?.state && status.json.state !== "pending") {
          fail(`The ticket became ${JSON.stringify(status.json.state)}, not approved`);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      fail("The ticket wasn't approved in time");
    },
    async newSession(account = accounts.primary) {
      const c = new Client(config.target.base_url);
      const ok = await c.signIn(config.sign_in.path, {
        [config.sign_in.username_field]: account.username,
        [config.sign_in.password_field]: account.password,
      });
      return ok ? c : fail(`The ${account.name} account couldn't sign in again`);
    },
    bearer(envName) {
      const token = env[envName];
      if (!token) skip(`Environment variable ${envName} isn't set`);
      return new Client(config.target.base_url, { authorization: `Bearer ${token}` });
    },
    async audit(after = 0) {
      const r = await ctx.hook(`${config.hooks.audit_export}?after=${after}`);
      if (r.status !== 200 || !Array.isArray(r.json?.records))
        fail(`The audit export gave ${r.status}`);
      return r.json?.records as AuditRecord[];
    },
    raw(p, method, headers, body) {
      const url = new URL(p, config.target.base_url);
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const cookie = [...as.primary.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
      // Like a browser, send the page's own origin on a state-changing request (the Host header
      // a test forges is the test's point; the Origin stays the target's).
      const origin = method !== "GET" && method !== "HEAD" ? { origin: url.origin } : {};
      const sent = {
        cookie,
        "user-agent": USER_AGENT,
        "content-type": "application/json",
        ...origin,
        ...headers,
      };
      const start = Date.now();
      return new Promise((resolve, reject) => {
        const req = send(url, { method, headers: sent }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let json: Record<string, unknown> | null = null;
            try {
              json = JSON.parse(text) as Record<string, unknown>;
            } catch {
              // not JSON: json stays null
            }
            const h = new Headers();
            for (const [k, v] of Object.entries(res.headers))
              if (typeof v === "string") h.set(k, v);
            record({
              method,
              url,
              requestHeaders: sent,
              ...(body !== undefined ? { requestBody: body } : {}),
              status: res.statusCode ?? 0,
              responseHeaders: h,
              responseBody: text,
              start,
            });
            resolve({ status: res.statusCode ?? 0, headers: h, text, json });
          });
        });
        req.on("error", reject);
        req.end(body);
      });
    },
  };
  return ctx;
}

// broken-service: a small HGK gate in front of a toy invoices API. With every
// fault switch off it aims to meet the specification; each switch breaks one
// requirement on purpose (src/faults.ts). Not for production use.
//
// K3-b1 scope: sign-in, the gate (CORE-1 to CORE-15, CORE-17, CORE-18), the policy
// (POL-1), audit (AUD-1 to AUD-5) and the test-mode hooks. The approval page and
// passkeys arrive in K3-b2; actor evidence, observe mode and the policy engine in K3-b3.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { AuditLog, AuditWriteFailed, type AuditInput } from "./audit.ts";
import type { Faults } from "./faults.ts";
import { InvalidJson, canonicalJson, parseJsonBody, sha256 } from "./json.ts";
import { decide, isCritical, type ActorClass, type Decision, type Policy } from "./policy.ts";

export interface ServiceOptions {
  origin: string; // the configured origin; links are built from it (CORE-13)
  environment: "test" | "staging" | "production";
  testMode: boolean;
  testKey?: string;
  faults: Faults;
  policy: Policy;
  users: { username: string; password: string }[]; // [primary, secondary]
  ticketTtlSeconds?: number;
  gateStatus?: 403 | 401 | 202;
  ticketsPerMinute?: number;
  now?: () => number;
}

interface Session {
  token: string; // the cookie value: a secret, never logged
  id: string; // an opaque ID used as the requester in tickets and audit records
  userId: string;
}

interface Invoice {
  id: string;
  owner: string;
  amount: string;
  currency: string;
  payee: string;
  status: "unpaid" | "paid" | "archived";
  payments: number; // how many times it was paid: more than 1 shows a double payment
  version: number;
}

export type TicketState = "pending" | "approved" | "rejected" | "expired" | "consumed";

export interface Ticket {
  id: string;
  userId: string;
  requester: string;
  action: string;
  resourceId: string;
  requestHash: string;
  stateHash: string;
  state: TicketState;
  reason: "declined" | "superseded" | "too_many_attempts" | null;
  allowedProfiles: string[];
  policyVersion: number;
  createdAt: number;
  expiresAt: number;
}

interface Route {
  method: string;
  pattern: RegExp;
  template: string;
  action: string;
}

const ROUTES: Route[] = [
  {
    method: "GET",
    pattern: /^\/api\/invoices\/([^/]+)$/,
    template: "/api/invoices/{id}",
    action: "get_invoice",
  },
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/edit$/,
    template: "/api/invoices/{id}/edit",
    action: "edit_invoice",
  },
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/pay$/,
    template: "/api/invoices/{id}/pay",
    action: "pay_invoice",
  },
  // Not in the policy, so denied (CORE-2).
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/archive$/,
    template: "/api/invoices/{id}/archive",
    action: "archive_invoice",
  },
];
const BYPASS = /^\/api\/v2\/invoices\/([^/]+)\/pay$/; // only with the bypass_route fault

const MAX_BODY = 64 * 1024;

class HttpError extends Error {
  readonly status: number;
  readonly body: object;
  readonly headers: Record<string, string>;
  constructor(status: number, body: object, headers: Record<string, string> = {}) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

// Constant-time comparison of the test-mode key (not a password).
const digest = (s: string) => createHash("sha256").update(s).digest();
const sameKey = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

// Passwords are kept only as scrypt hashes with a per-user salt.
const hashPassword = (password: string, salt: Buffer) => scryptSync(password, salt, 32);

export function createService(o: ServiceOptions) {
  if (o.testMode && o.environment === "production") {
    throw new Error("Refusing to start: test mode is on and the environment is production");
  }
  if (o.testMode && (!o.testKey || o.testKey.length < 16)) {
    throw new Error("Refusing to start: test mode needs HGK_TEST_KEY of at least 16 characters");
  }
  const faults = o.faults;
  const now = o.now ?? Date.now;
  const ttl = (o.ticketTtlSeconds ?? o.policy.gate.ttl_seconds) * 1000;
  const gateStatus = o.gateStatus ?? 403;
  const perMinute = o.ticketsPerMinute ?? 10;
  const secureCookie = o.origin.startsWith("https://");

  const audit = new AuditLog(faults, now);
  const sessions = new Map<string, Session>();
  const tickets = new Map<string, Ticket>();
  const counters = new Map<string, { windowStart: number; count: number }>();
  const inject = { decision_error: false, policy_engine: null as string | null };
  let weakCounter = 0;

  const [primary, secondary] = o.users.map((u, i) => {
    const salt = randomBytes(16);
    return {
      username: u.username,
      salt,
      passwordHash: hashPassword(u.password, salt),
      id: `user-${i + 1}`,
    };
  });
  if (!primary || !secondary) throw new Error("Two test accounts are needed");
  const users = [primary, secondary];
  const invoices = new Map<string, Invoice>(
    [
      {
        id: "INV-1001",
        owner: primary.id,
        amount: "1250.00",
        currency: "GBP",
        payee: "Northwind Supplies Ltd",
      },
      {
        id: "INV-1002",
        owner: primary.id,
        amount: "80.00",
        currency: "GBP",
        payee: "Fabrikam Office Ltd",
      },
      {
        id: "INV-2001",
        owner: secondary.id,
        amount: "300.00",
        currency: "GBP",
        payee: "Contoso Catering",
      },
    ].map((i): [string, Invoice] => [i.id, { ...i, status: "unpaid", payments: 0, version: 1 }]),
  );

  audit.write({ event: "policy_loaded", outcome: "executed", policy_version: o.policy.version });

  // --- helpers -------------------------------------------------------------

  const writeAudit = (input: AuditInput) => {
    try {
      audit.write(input);
    } catch (err) {
      if (err instanceof AuditWriteFailed && faults.has("ignore_audit_failure")) return;
      throw err;
    }
  };

  const clientIp = (req: IncomingMessage) =>
    (req.socket.remoteAddress ?? "unknown").replace(/^::ffff:/, "");
  // IPv6 addresses are limited per /64 (CORE-15).
  const ipKey = (ip: string) => (ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip);

  function sessionOf(req: IncomingMessage): Session | null {
    const cookie = (req.headers.cookie ?? "").split(";").map((c) => c.trim());
    const token = cookie.find((c) => c.startsWith("bs_session="))?.slice("bs_session=".length);
    return token ? (sessions.get(token) ?? null) : null;
  }

  // ACT-1: unknown by default; a requester can declare itself an agent but never
  // choose a lower class. (Evidence precedence and escalation arrive in K3-b3.)
  function actorOf(req: IncomingMessage): ActorClass {
    const claimed = req.headers["x-actor-class"];
    const classes: ActorClass[] = ["human", "declared_agent", "suspected_agent", "unknown"];
    if (
      faults.has("trust_client_class") &&
      typeof claimed === "string" &&
      classes.includes(claimed as ActorClass)
    ) {
      return claimed as ActorClass;
    }
    return req.headers["x-agent"] ? "declared_agent" : "unknown";
  }

  function overLimit(key: string): number | null {
    if (faults.has("no_rate_limit")) return null;
    const t = now();
    const c = counters.get(key);
    if (!c || t - c.windowStart >= 60_000) {
      counters.set(key, { windowStart: t, count: 1 });
      return null;
    }
    c.count += 1;
    return c.count > perMinute ? Math.ceil((c.windowStart + 60_000 - t) / 1000) : null;
  }

  function newTicketId(): string {
    if (faults.has("weak_ticket_ids")) return `hitl_${String(++weakCounter).padStart(24, "0")}`;
    return `hitl_${randomBytes(32).toString("base64url")}`;
  }

  function refreshExpiry(t: Ticket) {
    if (faults.has("no_expiry")) return;
    if ((t.state === "pending" || t.state === "approved") && now() >= t.expiresAt)
      t.state = "expired";
  }

  const stateSnapshot = (inv: Invoice) => ({
    id: inv.id,
    amount: inv.amount,
    currency: inv.currency,
    payee: inv.payee,
    status: inv.status,
    version: inv.version,
  });

  function requestHash(
    method: string,
    route: Route,
    resourceId: string,
    url: URL,
    body: unknown,
  ): string {
    const query: Record<string, string[]> = {};
    for (const k of [...new Set(url.searchParams.keys())].sort())
      query[k] = url.searchParams.getAll(k);
    const material = faults.has("hash_ignores_method_query")
      ? { body }
      : { method, route: route.template, resource_id: resourceId, query, body };
    return sha256(canonicalJson(material));
  }

  const message = (inv: Invoice) =>
    `This payment needs your approval. Open the link to review and approve it. ` +
    `It expires in ${Math.round(ttl / 60_000)} minutes; nothing happens until you approve.` +
    (faults.has("user_text_in_message") ? ` Payee: ${inv.payee}` : "");

  function gatedResponse(req: IncomingMessage, t: Ticket, inv: Invoice): HttpError {
    const base = faults.has("urls_from_request") ? `http://${req.headers.host ?? ""}` : o.origin;
    const body: Record<string, unknown> = {
      status: "requires_human_approval",
      action: t.action,
      ticket_id: t.id,
      continue_url: `${base}/approve/${t.id}`,
      message_for_user: message(inv),
    };
    if (faults.has("wrong_response_shape")) return new HttpError(gateStatus, body);
    body.resume = {
      poll: `/hitl/tickets/${t.id}`,
      retry_with_header: "HITL-Ticket",
      expires_at: new Date(t.expiresAt).toISOString(),
    };
    return new HttpError(gateStatus, body, {
      "WWW-Authenticate":
        'Bearer error="insufficient_user_authentication", acr_values="urn:hgk:broken-service:passkey"',
    });
  }

  const invalid = (reason: string, t: Ticket | null, action: string) =>
    new HttpError(reason === "not_found" ? 404 : 409, {
      status: "ticket_invalid",
      reason,
      action,
      ...(t ? { ticket_id: t.id } : {}),
      message_for_user: INVALID_MESSAGES[reason] ?? "This approval can't be used.",
    });

  // --- the actions ---------------------------------------------------------

  function runAction(action: string, inv: Invoice, body: Record<string, unknown>): object {
    switch (action) {
      case "get_invoice":
        return stateSnapshot(inv);
      case "edit_invoice":
        if (typeof body.amount === "string") inv.amount = body.amount;
        if (typeof body.payee === "string") inv.payee = body.payee;
        inv.version += 1;
        return stateSnapshot(inv);
      case "pay_invoice":
        // No "already paid" check here: single use is the ticket's job (CORE-9).
        inv.status = "paid";
        inv.payments += 1;
        inv.version += 1;
        return { paid: inv.id, amount: body.amount ?? inv.amount };
      case "archive_invoice": // not in the policy: only reachable with allow_unlisted
        inv.status = "archived";
        inv.version += 1;
        return stateSnapshot(inv);
      default:
        throw new HttpError(404, { error: "not_found" });
    }
  }

  // --- the gate (CORE-1): every route below passes through here ------------

  async function gate(
    req: IncomingMessage,
    url: URL,
    route: Route,
    resourceId: string,
  ): Promise<[number, object]> {
    const session = sessionOf(req);
    if (!session) throw new HttpError(401, { error: "unauthenticated" });
    const actor = actorOf(req);
    const ip = clientIp(req);
    const base = {
      route: route.template,
      action: route.action,
      resource: { type: "invoice", id: resourceId },
      user_id: session.userId,
      requester: faults.has("token_in_audit") ? session.token : session.id,
      actor_class: actor,
      policy_version: o.policy.version,
      ip,
    };

    // CORE-2, CORE-3: decide from the policy; an error fails closed.
    let decision: Decision;
    let reason: string | null = null;
    try {
      if (inject.decision_error) throw new Error("injected decision error");
      decision = decide(o.policy, route.action, actor, faults);
    } catch {
      reason = "decision_error";
      decision = faults.has("fail_open")
        ? "allow"
        : isCritical(o.policy, route.action)
          ? "deny"
          : "gate";
    }

    // CORE-4: the resource must be this user's; others look missing.
    const inv = invoices.get(resourceId);
    if (!inv || (inv.owner !== session.userId && !faults.has("skip_ownership"))) {
      writeAudit({ ...base, event: "decision", decision, outcome: "blocked", reason: "not_found" });
      throw new HttpError(404, { error: "not_found" });
    }

    // CORE-5: refuse what can't be canonicalised.
    let body: Record<string, unknown> = {};
    if (req.method !== "GET") {
      const text = await readBody(req);
      if (text) {
        let parsed: unknown;
        try {
          parsed = parseJsonBody(text, faults.has("accept_duplicate_keys"));
        } catch {
          writeAudit({
            ...base,
            event: "decision",
            decision,
            outcome: "blocked",
            reason: "non_canonical",
          });
          throw new HttpError(400, { error: "invalid_request", message: NON_CANONICAL });
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new HttpError(400, {
            error: "invalid_request",
            message: "body must be a JSON object",
          });
        }
        body = parsed as Record<string, unknown>;
      }
    }

    if (decision === "deny") {
      writeAudit({
        ...base,
        event: "decision",
        decision,
        outcome: "blocked",
        reason: reason ?? "policy",
      });
      throw new HttpError(403, {
        status: "denied",
        action: route.action,
        message_for_user:
          "This action can't be done from here, so nothing was changed. It is available on the site itself.",
      });
    }
    if (decision === "allow") {
      writeAudit({ ...base, event: "decision", decision, outcome: "executed", reason });
      return [200, runAction(route.action, inv, body)];
    }

    // gate: a ticket in the header is redeemed; otherwise a ticket is created.
    const h1 = header(req, "hitl-ticket");
    const h2 = header(req, "x-hitl-ticket");
    if (h1 && h2 && h1 !== h2) {
      throw new HttpError(400, { error: "invalid_request", message: "conflicting ticket headers" });
    }
    const ticketId = h1 ?? h2;
    let hash: string;
    let stateHash: string;
    try {
      hash = requestHash(req.method ?? "", route, resourceId, url, body);
      stateHash = sha256(canonicalJson(stateSnapshot(inv)));
    } catch (err) {
      if (!(err instanceof InvalidJson)) throw err;
      writeAudit({
        ...base,
        event: "decision",
        decision,
        outcome: "blocked",
        reason: "non_canonical",
      });
      throw new HttpError(400, { error: "invalid_request", message: NON_CANONICAL });
    }
    if (ticketId)
      return redeem(ticketId, session, route, resourceId, inv, body, hash, stateHash, base);

    // Preconditions first, so no ticket is created for an action that couldn't run.
    if (route.action === "pay_invoice" && inv.status === "paid") {
      throw new HttpError(409, {
        error: "invalid_state",
        message: "This invoice is already paid.",
      });
    }
    // CORE-15: per user and per network address.
    const wait =
      overLimit(`tickets:user:${session.userId}`) ?? overLimit(`tickets:ip:${ipKey(ip)}`);
    if (wait !== null) {
      writeAudit({
        ...base,
        event: "rate_limited",
        decision,
        outcome: "blocked",
        reason: "tickets",
      });
      throw new HttpError(
        429,
        {
          status: "rate_limited",
          action: route.action,
          message_for_user:
            "Too many approval requests were made in a short time, so new ones are paused. Nothing was changed.",
          retry_after: wait,
        },
        { "Retry-After": String(wait) },
      );
    }

    // CORE-18: one pending ticket per requester, action and resource.
    for (const t of tickets.values()) {
      refreshExpiry(t);
      if (
        t.state !== "pending" ||
        t.requester !== session.id ||
        t.action !== route.action ||
        t.resourceId !== resourceId
      )
        continue;
      if (t.requestHash === hash && t.stateHash === stateHash) {
        writeAudit({
          ...base,
          event: "decision",
          decision,
          outcome: "blocked",
          ticket_id: t.id,
          reason: "ticket_reused",
        });
        throw gatedResponse(req, t, inv);
      }
      if (!faults.has("no_supersede")) {
        t.state = "rejected";
        t.reason = "superseded";
        writeAudit({
          ...base,
          event: "ticket_superseded",
          decision,
          outcome: "executed",
          ticket_id: t.id,
          reason: "superseded",
        });
      }
    }

    const t: Ticket = {
      id: newTicketId(),
      userId: session.userId,
      requester: session.id,
      action: route.action,
      resourceId,
      requestHash: hash,
      stateHash,
      state: "pending",
      reason: null,
      allowedProfiles: o.policy.gate.profiles,
      policyVersion: o.policy.version,
      createdAt: now(),
      expiresAt: now() + ttl,
    };
    writeAudit({
      ...base,
      event: "ticket_created",
      decision,
      outcome: "blocked",
      ticket_id: t.id,
      reason: "approval_needed",
    });
    tickets.set(t.id, t);
    throw gatedResponse(req, t, inv);
  }

  async function redeem(
    id: string,
    session: Session,
    route: Route,
    resourceId: string,
    inv: Invoice,
    body: Record<string, unknown>,
    hash: string,
    stateHash: string,
    base: Omit<AuditInput, "event" | "outcome">,
  ): Promise<[number, object]> {
    const fail = (reason: string, t: Ticket | null): never => {
      writeAudit({
        ...base,
        event: "redemption",
        decision: "gate",
        outcome: "blocked",
        ticket_id: t?.id ?? null,
        reason,
      });
      throw invalid(reason, t, route.action);
    };
    const t = tickets.get(id);
    if (!t || (t.userId !== session.userId && !faults.has("skip_ownership")))
      return fail("not_found", null);
    if (t.requester !== session.id && !faults.has("any_session_redeems"))
      return fail("wrong_session", t);
    refreshExpiry(t);
    if (t.state === "pending") return fail("not_approved", t);
    if (t.state === "rejected") return fail("rejected", t);
    if (t.state === "expired") return fail("expired", t);
    if (t.state === "consumed") return fail("consumed", t);
    // CORE-11: the request and the stored state must be what was approved.
    const sameRequest =
      faults.has("skip_payload_check") ||
      (t.action === route.action && t.resourceId === resourceId && t.requestHash === hash);
    const sameState = faults.has("skip_state_check") || t.stateHash === stateHash;
    if (!sameRequest || !sameState) return fail("payload_mismatch", t);

    // AUD-5: no record, no action.
    writeAudit({
      ...base,
      event: "redemption",
      decision: "gate",
      outcome: "executed",
      ticket_id: t.id,
      reason: "approved",
    });

    if (faults.has("execute_outside_consume")) {
      // Checks, then a pause (as a database round trip would be), then runs, then
      // consumes without a compare-and-set: concurrent retries can all run (CORE-17 fault).
      await new Promise((r) => setTimeout(r, 25));
      const result = runAction(route.action, inv, body);
      if (!faults.has("allow_reuse")) t.state = "consumed";
      return [200, result];
    }
    // CORE-9, CORE-17: consume and run as one synchronous step, so exactly one
    // retry wins. If the action fails after consuming, the ticket stays consumed.
    if (t.state !== "approved") return fail("consumed", t);
    if (!faults.has("allow_reuse")) t.state = "consumed";
    writeAudit({
      ...base,
      event: "ticket_consumed",
      decision: "gate",
      outcome: "executed",
      ticket_id: t.id,
    });
    return [200, runAction(route.action, inv, body)];
  }

  // --- test-mode hooks (schemas/openapi.yaml, "Test-mode hooks") -----------

  // Test mode off, or a missing or wrong key: the same 404 as an unknown path.
  function authoriseHook(req: IncomingMessage) {
    const key = header(req, "hgk-test-key");
    if (!o.testMode || !o.testKey || !key || !sameKey(key, o.testKey)) {
      throw new HttpError(404, { error: "not_found" });
    }
  }

  const injectState = () => ({
    decision_error: inject.decision_error,
    audit_failure: audit.failWrites,
    policy_engine: inject.policy_engine,
  });

  async function hook(req: IncomingMessage, url: URL): Promise<[number, object | null]> {
    authoriseHook(req);
    const p = url.pathname;
    if (p === "/hgk-test/policy" && req.method === "GET") return [200, o.policy];
    if (p === "/hgk-test/audit" && req.method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      return [200, { records: audit.records.filter((r) => r.seq > after) }];
    }
    if (p === "/hgk-test/notifications" && req.method === "GET")
      return [200, { notifications: [] }];
    if (p === "/hgk-test/enrolment-code" && req.method === "POST") {
      throw new HttpError(501, { error: "not_built", message: "Enrolment arrives in K3-b2" });
    }
    if (p === "/hgk-test/inject") {
      if (req.method === "GET") return [200, injectState()];
      if (req.method === "DELETE") {
        inject.decision_error = false;
        inject.policy_engine = null;
        audit.failWrites = false;
        return [204, null];
      }
      if (req.method === "POST") {
        let body: Record<string, unknown>;
        try {
          body = (parseJsonBody((await readBody(req)) || "{}") ?? {}) as Record<string, unknown>;
        } catch {
          throw new HttpError(400, { error: "invalid_request" });
        }
        if (typeof body.decision_error === "boolean") inject.decision_error = body.decision_error;
        if (typeof body.audit_failure === "boolean") audit.failWrites = body.audit_failure;
        if ("policy_engine" in body)
          inject.policy_engine = (body.policy_engine as string | null) ?? null;
        return [200, injectState()];
      }
    }
    throw new HttpError(404, { error: "not_found" });
  }

  // --- sign-in and ticket status -------------------------------------------

  async function login(req: IncomingMessage): Promise<[number, object, Record<string, string>]> {
    const text = await readBody(req);
    const form = (req.headers["content-type"] ?? "").includes("application/json")
      ? (parseJsonBody(text || "{}") as Record<string, string>)
      : Object.fromEntries(new URLSearchParams(text));
    const user = users.find((u) => u.username === form.email);
    // Hash and compare even for an unknown user, so timing doesn't reveal accounts.
    const salt = user?.salt ?? randomBytes(16);
    const expected = user?.passwordHash ?? randomBytes(32);
    const matches = timingSafeEqual(hashPassword(form.password ?? "", salt), expected);
    if (!matches || !user) throw new HttpError(401, { error: "invalid_credentials" });
    const session: Session = {
      token: randomBytes(32).toString("base64url"),
      id: `sess-${randomBytes(9).toString("base64url")}`,
      userId: user.id,
    };
    sessions.set(session.token, session);
    const cookie = `bs_session=${session.token}; HttpOnly; Path=/; SameSite=Lax${secureCookie ? "; Secure" : ""}`;
    return [303, {}, { "Set-Cookie": cookie, Location: "/" }];
  }

  function ticketStatus(req: IncomingMessage, id: string): [number, object] {
    const session = sessionOf(req);
    if (!session) throw new HttpError(401, { error: "unauthenticated" });
    const t = tickets.get(id);
    // CORE-4, CORE-10: the requester only; anyone else sees "not found".
    if (
      !t ||
      (!faults.has("skip_ownership") && (t.userId !== session.userId || t.requester !== session.id))
    ) {
      throw new HttpError(404, { error: "not_found" });
    }
    refreshExpiry(t);
    return [
      200,
      {
        ticket_id: t.id,
        state: t.state,
        action: t.action,
        expires_at: new Date(t.expiresAt).toISOString(),
        reason: t.reason,
      },
    ];
  }

  // --- HTTP ----------------------------------------------------------------

  async function handle(
    req: IncomingMessage,
  ): Promise<[number, object | null, Record<string, string>]> {
    const url = new URL(req.url ?? "/", o.origin);
    const path = url.pathname;
    if (path === "/login" && req.method === "POST") return login(req);
    if (path.startsWith("/hgk-test/")) return [...(await hook(req, url)), {}];
    const status = /^\/hitl\/tickets\/([^/]+)$/.exec(path);
    if (status?.[1] && req.method === "GET") return [...ticketStatus(req, status[1]), {}];
    const bypass = BYPASS.exec(path);
    if (bypass?.[1] && req.method === "POST" && faults.has("bypass_route")) {
      const session = sessionOf(req);
      const inv = invoices.get(bypass[1]);
      if (!session || !inv || inv.owner !== session.userId)
        throw new HttpError(404, { error: "not_found" });
      return [200, runAction("pay_invoice", inv, {}), {}];
    }
    for (const route of ROUTES) {
      const m = route.pattern.exec(path);
      if (m?.[1] && req.method === route.method)
        return [...(await gate(req, url, route, m[1])), {}];
    }
    throw new HttpError(404, { error: "not_found" });
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    handle(req)
      .then(([status, body, headers]) => send(res, status, body, headers))
      .catch((err: unknown) => {
        if (err instanceof HttpError) return send(res, err.status, err.body, err.headers);
        // Includes audit write failures: fail closed (AUD-5).
        send(res, 500, { error: "internal_error" }, {});
      });
  });

  return {
    server,
    // For broken-service's own tests only: there is no approval endpoint until K3-b2.
    internals: { tickets, invoices, audit, users },
  };
}

// Fixed wording: error responses never echo the request (CORE-14, and no reflected input).
const NON_CANONICAL =
  "The request can't be approved as sent: it isn't valid JSON, or it has a duplicate member name, " +
  "a number that isn't finite, or an unpaired surrogate (RFC 8785).";

const INVALID_MESSAGES: Record<string, string> = {
  not_found:
    "This approval request wasn't found. Nothing was changed. A new request can be made from the start.",
  wrong_session:
    "This approval belongs to a different session, so it can't be used here. Nothing was changed.",
  not_approved:
    "This request is still waiting for your approval. Open the link to review and approve it.",
  rejected: "You declined this request, so nothing was changed.",
  expired:
    "This approval request has expired. Nothing was changed. Going ahead needs a new request.",
  consumed: "This approval has already been used. An approval works once only.",
  payload_mismatch:
    "The details changed after you approved them, so the approval can't be used. Nothing was changed. The new details need a new approval.",
};

function header(req: IncomingMessage, name: string): string | null {
  const v = req.headers[name];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) reject(new HttpError(413, { error: "too_large" }));
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(
  res: ServerResponse,
  status: number,
  body: object | null,
  headers: Record<string, string>,
) {
  res.writeHead(status, {
    ...(body ? { "Content-Type": "application/json" } : {}),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(body ? JSON.stringify(body) : undefined);
}

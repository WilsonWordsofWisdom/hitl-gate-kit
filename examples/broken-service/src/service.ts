// broken-service: a small HGK gate in front of a toy invoices API. With every
// fault switch off it aims to meet the specification; each switch breaks one
// requirement on purpose (src/faults.ts). Not for production use.
//
// K3-b1: sign-in, the gate (CORE-1 to CORE-15, CORE-17, CORE-18), the policy (POL-1),
// audit (AUD-1 to AUD-5) and the test-mode hooks. K3-b2: the approval page, passkey
// approval and enrolment, credential management (APR-1 to APR-11, CORE-8, CORE-19).
// K3-b3: actor evidence (ACT-2, ACT-3), observe mode (CORE-16), the policy-engine
// stub (POL-2), bearer tokens (CORE-10) and minimised evidence (AUD-6).
import {
  X509Certificate,
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { decodeAttestationObject } from "@simplewebauthn/server/helpers";
import { APPROVAL_HEADERS, APPROVE_JS, approvalPage, isDisguised } from "./approval-page.ts";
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
  approvalsPerMinute?: number;
  // Observe mode (CORE-16): set only by deployment configuration, with an end time.
  observe?: { until: number | null };
  // Attestation keys trusted only in test mode (APR-8): the suite's virtual
  // authenticator key (conformance/fixtures/test-attestation-key.pem), as SPKI PEM.
  testAttestationKeys?: string[];
  // Behaviour-signal weights and the score at which a requester is a suspected agent.
  signals?: { weights: Record<string, number>; threshold: number };
  now?: () => number;
}

interface Session {
  token: string; // the cookie value or bearer token: a secret, never logged
  id: string; // the requester in tickets and audit records: a session, or OAuth client plus user
  userId: string;
  createdAt: number;
  kind: "cookie" | "token";
  agentClient: boolean; // a token for a client registered as an agent: protocol identity (ACT-2)
}

interface ActorResult {
  cls: ActorClass;
  rule: string;
  evidence: Record<string, unknown>;
}

const DEFAULT_SIGNALS: { weights: Record<string, number>; threshold: number } = {
  weights: { webdriver: 50, untrusted_events: 30, no_pointer: 20, regular_timing: 15 },
  threshold: 50,
};
const OBSERVE_MAX_MS = 24 * 3_600_000;
const TOKEN_EXCHANGE = "urn:ietf:params:oauth:grant-type:token-exchange";

interface Invoice {
  id: string;
  owner: string;
  amount: string;
  currency: string;
  payee: string;
  status: "unpaid" | "paid" | "archived" | "written_off";
  payments: number; // how many times it was paid: more than 1 shows a double payment
  version: number;
}

export interface Credential {
  id: string; // base64url credential ID
  userId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports: string[];
  createdAt: number;
  usableFrom: number; // after the cooling-off period (APR-9)
  enrolledVia: "enrolment_code" | "existing_credential" | "password";
  attested: boolean; // a trusted attestation at registration (APR-8)
}

interface Account {
  userId: string;
  recoveryEmail: string;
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
  summary: Record<string, string>; // what the approval page shows (APR-4)
  confirmationCode: string; // APR-7
  agentEvidence: boolean; // APR-6
  failedAttempts: number; // CORE-19
  createdAt: number;
  expiresAt: number;
}

interface Route {
  method: string;
  pattern: RegExp;
  template: string;
  action: string;
  resource: "invoice" | "account";
}

const ROUTES: Route[] = [
  {
    method: "GET",
    pattern: /^\/api\/invoices\/([^/]+)$/,
    template: "/api/invoices/{id}",
    action: "get_invoice",
    resource: "invoice",
  },
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/edit$/,
    template: "/api/invoices/{id}/edit",
    action: "edit_invoice",
    resource: "invoice",
  },
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/pay$/,
    template: "/api/invoices/{id}/pay",
    action: "pay_invoice",
    resource: "invoice",
  },
  // Approvable only through a profile broken-service doesn't offer (APR-11).
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/write-off$/,
    template: "/api/invoices/{id}/write-off",
    action: "write_off_invoice",
    resource: "invoice",
  },
  // Not in the policy, so denied (CORE-2).
  {
    method: "POST",
    pattern: /^\/api\/invoices\/([^/]+)\/archive$/,
    template: "/api/invoices/{id}/archive",
    action: "archive_invoice",
    resource: "invoice",
  },
  // The reserved credential and recovery actions (APR-9), on the signed-in account.
  {
    method: "POST",
    pattern: /^\/api\/account\/credentials$/,
    template: "/api/account/credentials",
    action: "approver_credential_add",
    resource: "account",
  },
  {
    method: "POST",
    pattern: /^\/api\/account\/credentials\/remove$/,
    template: "/api/account/credentials/remove",
    action: "approver_credential_remove",
    resource: "account",
  },
  {
    method: "POST",
    pattern: /^\/api\/account\/recovery$/,
    template: "/api/account/recovery",
    action: "recovery_change",
    resource: "account",
  },
];
const BYPASS = /^\/api\/v2\/invoices\/([^/]+)\/pay$/; // only with the bypass_route fault

const MAX_BODY = 64 * 1024;
const FRESH_SIGNIN_MS = 10 * 60_000; // enrolment needs a recent full sign-in (APR-5)
const CHALLENGE_MS = 5 * 60_000; // APR-3
const ENROLMENT_CODE_MS = 15 * 60_000; // APR-5
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32: 5 bits a character
const CONFIRM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0, O, 1, I or L (APR-7)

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

/** A response that isn't JSON (the approval page and its script). */
class RawResponse {
  readonly status: number;
  readonly type: string;
  readonly text: string;
  readonly headers: Record<string, string>;
  constructor(status: number, type: string, text: string, headers: Record<string, string>) {
    this.status = status;
    this.type = type;
    this.text = text;
    this.headers = headers;
  }
}

type Result = [number, object | null, Record<string, string>] | RawResponse;

// Constant-time comparison of keys and codes (not passwords).
const digest = (s: string) => createHash("sha256").update(s).digest();
const sameKey = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

// Passwords are kept only as scrypt hashes with a per-user salt.
const hashPassword = (password: string, salt: Buffer) => scryptSync(password, salt, 32);

const randomFrom = (alphabet: string, n: number) =>
  Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join("");

export function createService(o: ServiceOptions) {
  if (o.testMode && o.environment === "production") {
    throw new Error("Refusing to start: test mode is on and the environment is production");
  }
  if (o.testMode && (!o.testKey || o.testKey.length < 16)) {
    throw new Error("Refusing to start: test mode needs HGK_TEST_KEY of at least 16 characters");
  }
  const faults = o.faults;
  const now = o.now ?? Date.now;
  const gateSettings = o.policy.gate;
  const ttl = (o.ticketTtlSeconds ?? gateSettings.ttl_seconds) * 1000;
  const gateStatus = o.gateStatus ?? 403;
  const perMinute = o.ticketsPerMinute ?? 10;
  const approvalsPerMinute = o.approvalsPerMinute ?? 10;
  const maxFailed = gateSettings.max_failed_attempts ?? 5;
  const maxPending = gateSettings.max_pending ?? 3;
  const coolingOff = Number(gateSettings.credential_cooling_off_seconds ?? 0) * 1000;
  const declineCooldown = Number(gateSettings.decline_cooldown_seconds ?? 0) * 1000;
  const crossDevice = gateSettings.cross_device === "device" ? "device" : "session";
  const secureCookie = o.origin.startsWith("https://");
  const rpID = new URL(o.origin).hostname;
  const csrfKey = randomBytes(32);
  // APR-8: the attestation keys trusted. This demo trusts no production roots, and its
  // test keys only in test mode.
  const attestationKeys = (o.testMode ? (o.testAttestationKeys ?? []) : []).map((pem) =>
    createPublicKey(pem).export({ type: "spki", format: "der" }).toString("base64"),
  );

  const audit = new AuditLog(faults, now);
  const sessions = new Map<string, Session>();
  const tickets = new Map<string, Ticket>();
  const counters = new Map<string, { windowStart: number; count: number }>();
  const inject = { decision_error: false, policy_engine: null as string | null };
  const credentials = new Map<string, Credential>();
  const enrolmentCodes = new Map<string, { userId: string; expiresAt: number; used: boolean }>();
  const regChallenges = new Map<
    string,
    {
      userId: string;
      sessionId: string;
      challenge: string;
      codeId: string | null;
      expiresAt: number;
      used: boolean;
    }
  >();
  const approvalChallenges = new Map<
    string,
    {
      ticketId: string;
      userId: string;
      sessionId: string;
      nonce: string;
      challenge: string;
      expiresAt: number;
      used: boolean;
    }
  >();
  const notifications = new Map<
    string,
    { ts: string; channel: string; kind: string; text: string }[]
  >();
  const declinedUntil = new Map<string, number>();
  const tokens = new Map<string, { session: Session; audience: string; act?: { sub: string } }>();
  const earlierEvidence = new Map<string, ActorClass>(); // ACT-3, per requester
  const signals = o.signals ?? DEFAULT_SIGNALS;
  // CORE-16: observe mode comes from configuration, with an end time at most 24 h ahead.
  const observe = { on: !!o.observe, until: o.observe?.until ?? null, announcedOff: false };
  if (o.observe) {
    if (observe.until === null && !faults.has("observe_no_end")) {
      throw new Error("Refusing to start: observe mode needs an end time (HGK_OBSERVE_UNTIL)");
    }
    if (
      observe.until !== null &&
      (observe.until <= now() || observe.until > now() + OBSERVE_MAX_MS)
    ) {
      throw new Error(
        "Refusing to start: the observe-mode end time must be within the next 24 hours",
      );
    }
  }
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
  const accounts = new Map<string, Account>(
    users.map((u) => [
      u.id,
      { userId: u.id, recoveryEmail: `recovery-${u.id}@example.test`, version: 1 },
    ]),
  );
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
        id: "INV-1003",
        owner: primary.id,
        amount: "45.00",
        currency: "GBP",
        payee: "Tailspin Toys",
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
  // The starting state, which the reset hook restores for a test account.
  const seedInvoices = new Map([...invoices].map(([id, inv]) => [id, { ...inv }]));

  audit.write({ event: "policy_loaded", outcome: "executed", policy_version: o.policy.version });
  if (observe.on) {
    // Turning observe mode on is audited and raises an alert (CORE-16).
    audit.write({
      event: "observe_mode_on",
      outcome: "executed",
      reason: `alert: until ${observe.until === null ? "no end" : new Date(observe.until).toISOString()}`,
    });
  }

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
    // An OAuth client acting for a user: the token must be issued for this service (CORE-10).
    const auth = header(req, "authorization");
    if (auth?.startsWith("Bearer ")) {
      const t = tokens.get(auth.slice(7).trim());
      if (!t && faults.has("trust_unvalidated_act")) return unvalidatedJwt(auth.slice(7).trim());
      if (!t || (t.audience !== o.origin && !faults.has("accept_foreign_token"))) return null;
      return t.session;
    }
    const cookie = (req.headers.cookie ?? "").split(";").map((c) => c.trim());
    const token = cookie.find((c) => c.startsWith("bs_session="))?.slice("bs_session=".length);
    return token ? (sessions.get(token) ?? null) : null;
  }

  // ACT-4 fault: a JWT's claims (sub, aud, exp, act) read without checking its signature.
  function unvalidatedJwt(jwt: string): Session | null {
    let claims: Record<string, unknown>;
    try {
      claims = JSON.parse(
        Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"),
      ) as Record<string, unknown>;
    } catch {
      return null;
    }
    const user = users.find((u) => u.username === claims.sub);
    if (!user || claims.aud !== o.origin || !(Number(claims.exp) * 1000 > now())) return null;
    const actor = (claims.act as { sub?: unknown } | undefined)?.sub;
    return {
      token: jwt,
      id: `client:jwt:${user.id}${typeof actor === "string" ? `:actor:${actor}` : ""}`,
      userId: user.id,
      createdAt: now(),
      kind: "token",
      agentClient: actor !== undefined,
    };
  }

  function requireSession(req: IncomingMessage): Session {
    const s = sessionOf(req);
    if (!s) throw new HttpError(401, { error: "unauthenticated" });
    return s;
  }

  /** Approving and enrolling passkeys happen in a person's browser session, never with a token. */
  function requireBrowserSession(req: IncomingMessage): Session {
    const s = requireSession(req);
    if (s.kind !== "cookie") throw new HttpError(403, { error: "browser_session_required" });
    return s;
  }

  const csrfFor = (s: Session) => createHmac("sha256", csrfKey).update(s.id).digest("base64url");

  // APR-10: approve and decline need the session's CSRF token.
  function checkCsrf(req: IncomingMessage, s: Session) {
    if (faults.has("no_csrf")) return;
    const sent = header(req, "x-csrf-token");
    if (!sent || !sameKey(sent, csrfFor(s))) throw new HttpError(403, { error: "csrf" });
  }

  /** Behaviour score from the X-Signals header: weights of the signals that fired. */
  function behaviour(req: IncomingMessage): { score: number; fired: string[]; raw: unknown } {
    let raw: unknown;
    try {
      raw = JSON.parse(header(req, "x-signals") ?? "null");
    } catch {
      raw = null;
    }
    if (!raw || typeof raw !== "object") return { score: 0, fired: [], raw: null };
    const r = raw as Record<string, unknown>;
    const fired = ["webdriver", "untrusted_events", "no_pointer"].filter((k) => r[k] === true);
    const gaps = Array.isArray(r.keystroke_intervals) ? (r.keystroke_intervals as number[]) : [];
    if (gaps.length >= 5) {
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
      if (sd < 5) fired.push("regular_timing");
    }
    return { score: fired.reduce((a, k) => a + (signals.weights[k] ?? 0), 0), fired, raw };
  }

  // ACT-1 to ACT-3: unknown by default; a requester can declare itself an agent but
  // never choose a lower class; stronger evidence wins; agent evidence persists.
  function actorOf(req: IncomingMessage, session: Session): ActorResult {
    const b = behaviour(req);
    // AUD-6: only what explains the class, not raw behaviour data.
    const evidence = (rule: string): Record<string, unknown> => ({
      rule,
      signals: b.fired,
      score: b.score,
      ...(faults.has("raw_signals_in_audit") && b.raw !== null ? { raw: b.raw } : {}),
    });
    const claimed = req.headers["x-actor-class"];
    const classes: ActorClass[] = ["human", "declared_agent", "suspected_agent", "unknown"];
    let result: ActorResult;
    if (
      faults.has("trust_client_class") &&
      typeof claimed === "string" &&
      classes.includes(claimed as ActorClass)
    ) {
      result = {
        cls: claimed as ActorClass,
        rule: "client_claim",
        evidence: evidence("client_claim"),
      };
    } else if (faults.has("score_overrides_declaration") && b.score >= signals.threshold) {
      result = {
        cls: "suspected_agent",
        rule: "behaviour_score",
        evidence: evidence("behaviour_score"),
      };
    } else if (session.agentClient) {
      result = {
        cls: "declared_agent",
        rule: "protocol_identity",
        evidence: evidence("protocol_identity"),
      };
    } else if (req.headers["x-agent"]) {
      result = {
        cls: "declared_agent",
        rule: "self_declaration",
        evidence: evidence("self_declaration"),
      };
    } else if (b.score >= signals.threshold) {
      result = {
        cls: "suspected_agent",
        rule: "behaviour_score",
        evidence: evidence("behaviour_score"),
      };
    } else {
      const earlier = faults.has("class_resets_per_request")
        ? undefined
        : earlierEvidence.get(session.id);
      result = earlier
        ? { cls: earlier, rule: "earlier_evidence", evidence: evidence("earlier_evidence") }
        : { cls: "unknown", rule: "default", evidence: evidence("default") };
    }
    // ACT-3: agent evidence stays with the session (or client) for later requests.
    if (
      (result.cls === "declared_agent" || result.cls === "suspected_agent") &&
      !earlierEvidence.has(session.id)
    ) {
      earlierEvidence.set(session.id, result.cls);
    }
    return result;
  }

  /** The stricter of two decisions: deny > gate > allow. */
  const stricter = (a: Decision, b: Decision): Decision =>
    a === "deny" || b === "deny" ? "deny" : a === "gate" || b === "gate" ? "gate" : "allow";

  /** Observe mode in force now? It ends by itself at its end time (CORE-16). */
  function observing(): boolean {
    if (!observe.on) return false;
    if (observe.until !== null && now() >= observe.until) {
      if (!observe.announcedOff) {
        observe.announcedOff = true;
        writeAudit({ event: "observe_mode_off", outcome: "executed", reason: "end time reached" });
      }
      return false;
    }
    return true;
  }

  function overLimit(key: string, limit: number): number | null {
    if (faults.has("no_rate_limit")) return null;
    const t = now();
    const c = counters.get(key);
    if (!c || t - c.windowStart >= 60_000) {
      counters.set(key, { windowStart: t, count: 1 });
      return null;
    }
    c.count += 1;
    return c.count > limit ? Math.ceil((c.windowStart + 60_000 - t) / 1000) : null;
  }

  const rateLimited = (action: string, wait: number) =>
    new HttpError(
      429,
      {
        status: "rate_limited",
        action,
        message_for_user:
          "Too many approval requests were made in a short time, so new ones are paused. Nothing was changed.",
        retry_after: wait,
      },
      { "Retry-After": String(wait) },
    );

  function newTicketId(): string {
    if (faults.has("weak_ticket_ids")) return `hitl_${String(++weakCounter).padStart(24, "0")}`;
    return `hitl_${randomBytes(32).toString("base64url")}`;
  }

  function refreshExpiry(t: Ticket) {
    if (faults.has("no_expiry")) return;
    if ((t.state === "pending" || t.state === "approved") && now() >= t.expiresAt)
      t.state = "expired";
  }

  function notify(userId: string, kind: string, text: string) {
    if (faults.has("no_credential_notice")) return;
    const list = notifications.get(userId) ?? [];
    for (const channel of ["email", "in_app"])
      list.push({ ts: new Date(now()).toISOString(), channel, kind, text });
    notifications.set(userId, list);
  }

  const userCredentials = (userId: string) =>
    [...credentials.values()].filter((c) => c.userId === userId);

  // --- resources -----------------------------------------------------------

  interface Resource {
    type: string;
    id: string;
    owner: string;
    snapshot: () => object;
    summary: (action: string) => Record<string, string>;
  }

  function invoiceResource(inv: Invoice): Resource {
    return {
      type: "invoice",
      id: inv.id,
      owner: inv.owner,
      snapshot: () => ({
        id: inv.id,
        amount: inv.amount,
        currency: inv.currency,
        payee: inv.payee,
        status: inv.status,
        version: inv.version,
      }),
      summary: (action) => ({
        Action: action === "write_off_invoice" ? "Write off an invoice" : "Pay an invoice",
        Amount: `${inv.amount} ${inv.currency}`,
        To: inv.payee,
        Invoice: inv.id,
      }),
    };
  }

  function accountResource(acct: Account): Resource {
    return {
      type: "account",
      id: acct.userId,
      owner: acct.userId,
      snapshot: () => ({
        user: acct.userId,
        credentials: userCredentials(acct.userId)
          .map((c) => c.id)
          .sort(),
        recovery_email: acct.recoveryEmail,
        version: acct.version,
      }),
      summary: (action) => ({
        Action:
          action === "approver_credential_add"
            ? "Add a passkey"
            : action === "approver_credential_remove"
              ? "Remove a passkey"
              : "Change recovery details",
        Account: users.find((u) => u.id === acct.userId)?.username ?? acct.userId,
      }),
    };
  }

  function resourceFor(route: Route, id: string, session: Session): Resource | null {
    if (route.resource === "account") {
      const acct = accounts.get(session.userId);
      return acct ? accountResource(acct) : null;
    }
    const inv = invoices.get(id);
    return inv ? invoiceResource(inv) : null;
  }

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

  function message(t: Ticket): string {
    const what = t.action === "pay_invoice" ? "This payment" : "This change";
    return (
      `${what} needs your approval. Open the link to review and approve it. ` +
      `It expires in ${Math.round(ttl / 60_000)} minutes; nothing happens until you approve.` +
      (faults.has("user_text_in_message") && t.summary.To ? ` Payee: ${t.summary.To}` : "")
    );
  }

  function gatedResponse(req: IncomingMessage, t: Ticket): HttpError {
    const base = faults.has("urls_from_request") ? `http://${req.headers.host ?? ""}` : o.origin;
    const body: Record<string, unknown> = {
      status: "requires_human_approval",
      action: t.action,
      ticket_id: t.id,
      continue_url: `${base}/approve/${t.id}`,
      message_for_user: message(t),
    };
    if (faults.has("wrong_response_shape")) return new HttpError(gateStatus, body);
    body.resume = {
      poll: `/hitl/tickets/${t.id}`,
      retry_with_header: "HITL-Ticket",
      expires_at: new Date(t.expiresAt).toISOString(),
    };
    body.confirmation_code = t.confirmationCode;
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

  // --- registration (APR-5, APR-9) -----------------------------------------

  interface PreparedCredential {
    challengeId: string;
    credential: Omit<Credential, "createdAt" | "usableFrom" | "enrolledVia">;
  }

  /** Verifies a registration response; the challenge is used up only when stored. */
  async function verifyRegistration(
    session: Session,
    body: Record<string, unknown>,
  ): Promise<PreparedCredential> {
    const challengeId = typeof body.challenge_id === "string" ? body.challenge_id : "";
    const ch = regChallenges.get(challengeId);
    if (
      !ch ||
      ch.used ||
      ch.userId !== session.userId ||
      ch.sessionId !== session.id ||
      now() >= ch.expiresAt
    ) {
      throw new HttpError(400, { error: "invalid_registration" });
    }
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: body.response as RegistrationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: o.origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      throw new HttpError(400, { error: "invalid_registration" });
    }
    if (!result.verified) throw new HttpError(400, { error: "invalid_registration" });
    const c = result.registrationInfo.credential;
    // APR-8: attested only by a full attestation (x5c) whose certificate key is trusted.
    // The library has checked its signature; with no roots it doesn't check the chain.
    const x5c = decodeAttestationObject(result.registrationInfo.attestationObject)
      .get("attStmt")
      .get("x5c");
    const attested =
      result.registrationInfo.fmt !== "none" &&
      !!x5c?.[0] &&
      attestationKeys.includes(
        new X509Certificate(Buffer.from(x5c[0])).publicKey
          .export({ type: "spki", format: "der" })
          .toString("base64"),
      );
    return {
      challengeId,
      credential: {
        id: c.id,
        userId: session.userId,
        publicKey: new Uint8Array(c.publicKey),
        counter: c.counter,
        transports: c.transports ?? [],
        attested,
      },
    };
  }

  function storeCredential(
    p: PreparedCredential,
    via: Credential["enrolledVia"],
    usableFrom: number,
  ) {
    const ch = regChallenges.get(p.challengeId);
    if (!ch || ch.used) throw new HttpError(400, { error: "invalid_registration" });
    ch.used = true;
    if (ch.codeId) {
      const code = enrolmentCodes.get(ch.codeId);
      if (!code || code.used || now() >= code.expiresAt)
        throw new HttpError(400, { error: "invalid_registration" });
      code.used = true;
    }
    credentials.set(p.credential.id, {
      ...p.credential,
      createdAt: now(),
      usableFrom,
      enrolledVia: via,
    });
  }

  // POST /webauthn/register/options: the first passkey needs an enrolment code;
  // later ones are added through the gated approver_credential_add action.
  async function registerOptions(req: IncomingMessage): Promise<Result> {
    const session = requireBrowserSession(req);
    const body = await jsonBody(req);
    if (now() - session.createdAt > FRESH_SIGNIN_MS)
      throw new HttpError(403, { error: "signin_not_fresh" });
    const first = userCredentials(session.userId).length === 0;
    let codeId: string | null = null;
    if (first && !faults.has("password_enrols_credential")) {
      const code =
        typeof body.enrolment_code === "string"
          ? body.enrolment_code.replace(/[\s-]/g, "").toUpperCase()
          : "";
      const wait = overLimit(`enrol:${session.userId}`, 5);
      const id = sha256(`enrol:${code}`);
      const found = enrolmentCodes.get(id);
      if (
        wait !== null ||
        !found ||
        found.used ||
        found.userId !== session.userId ||
        now() >= found.expiresAt
      ) {
        throw new HttpError(403, { error: "enrolment_code_required" });
      }
      codeId = id;
    }
    const user = users.find((u) => u.id === session.userId);
    const options = await generateRegistrationOptions({
      rpName: "broken-service",
      rpID,
      userName: user?.username ?? session.userId,
      userID: new TextEncoder().encode(session.userId),
      attestationType: "direct", // APR-8
      excludeCredentials: userCredentials(session.userId).map((c) => ({
        id: c.id,
        transports: c.transports,
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    const challengeId = randomBytes(18).toString("base64url");
    regChallenges.set(challengeId, {
      userId: session.userId,
      sessionId: session.id,
      challenge: options.challenge,
      codeId,
      expiresAt: now() + CHALLENGE_MS,
      used: false,
    });
    return [200, { options, challenge_id: challengeId }, {}];
  }

  // POST /webauthn/register/verify: stores the first passkey. Later passkeys go
  // through the gate, unless credential_change_not_gated is on.
  async function registerVerify(req: IncomingMessage): Promise<Result> {
    const session = requireBrowserSession(req);
    const body = await jsonBody(req);
    const first = userCredentials(session.userId).length === 0;
    if (!first && !faults.has("credential_change_not_gated")) {
      throw new HttpError(403, {
        error: "use_gated_action",
        message: "Adding another passkey needs approval: POST /api/account/credentials.",
      });
    }
    const prepared = await verifyRegistration(session, body);
    const via = first
      ? faults.has("password_enrols_credential")
        ? "password"
        : "enrolment_code"
      : "password";
    storeCredential(
      prepared,
      via,
      first ? now() : now() + (faults.has("no_cooling_off") ? 0 : coolingOff),
    );
    writeAudit({
      event: "credential_added",
      outcome: "executed",
      user_id: session.userId,
      requester: session.id,
      reason: via,
    });
    if (!first) notify(session.userId, "credential_added", "A passkey was added to your account.");
    return [200, { credential_id: prepared.credential.id }, {}];
  }

  // --- the actions ---------------------------------------------------------

  function runAction(
    action: string,
    res: Resource,
    body: Record<string, unknown>,
    prepared: PreparedCredential | null,
  ): object {
    const inv = res.type === "invoice" ? invoices.get(res.id) : undefined;
    const acct = res.type === "account" ? accounts.get(res.id) : undefined;
    switch (action) {
      case "get_invoice":
        return res.snapshot();
      case "edit_invoice":
        if (!inv) break;
        if (typeof body.amount === "string") inv.amount = body.amount;
        if (typeof body.payee === "string") inv.payee = body.payee;
        inv.version += 1;
        return res.snapshot();
      case "pay_invoice":
        if (!inv) break;
        // No "already paid" check here: single use is the ticket's job (CORE-9).
        inv.status = "paid";
        inv.payments += 1;
        inv.version += 1;
        return { paid: inv.id, amount: body.amount ?? inv.amount };
      case "write_off_invoice":
      case "archive_invoice": // archive isn't in the policy: only reachable with allow_unlisted
        if (!inv) break;
        inv.status = action === "archive_invoice" ? "archived" : "written_off";
        inv.version += 1;
        return res.snapshot();
      case "approver_credential_add":
        if (!acct || !prepared) break;
        storeCredential(
          prepared,
          "existing_credential",
          now() + (faults.has("no_cooling_off") ? 0 : coolingOff),
        );
        acct.version += 1;
        notify(
          acct.userId,
          "credential_added",
          "A passkey was added to your account. If this wasn't you, go to the site directly and remove it.",
        );
        return {
          credential_id: prepared.credential.id,
          usable_from: new Date(
            credentials.get(prepared.credential.id)?.usableFrom ?? 0,
          ).toISOString(),
        };
      case "approver_credential_remove": {
        if (!acct) break;
        const c = credentials.get(String(body.credential_id));
        if (!c || c.userId !== acct.userId) throw new HttpError(404, { error: "not_found" });
        credentials.delete(c.id);
        acct.version += 1;
        notify(
          acct.userId,
          "credential_removed",
          "A passkey was removed from your account. If this wasn't you, go to the site directly.",
        );
        return { removed: c.id };
      }
      case "recovery_change":
        if (!acct || typeof body.recovery_email !== "string")
          throw new HttpError(400, { error: "invalid_request" });
        acct.recoveryEmail = body.recovery_email;
        acct.version += 1;
        notify(
          acct.userId,
          "recovery_changed",
          "Your recovery details were changed. If this wasn't you, go to the site directly.",
        );
        return { changed: true };
    }
    throw new HttpError(404, { error: "not_found" });
  }

  // --- the gate (CORE-1): every route below passes through here ------------

  async function gate(req: IncomingMessage, url: URL, route: Route, id: string): Promise<Result> {
    const session = requireSession(req);
    const actorResult = actorOf(req, session);
    const actor = actorResult.cls;
    const ip = clientIp(req);
    const res = resourceFor(route, id, session);
    const base = {
      route: route.template,
      action: route.action,
      resource: { type: route.resource, id: res?.id ?? id },
      user_id: session.userId,
      requester: faults.has("token_in_audit") ? session.token : session.id,
      actor_class: actor,
      actor_rule: actorResult.rule,
      evidence: actorResult.evidence,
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
    // POL-2: an external policy engine can only make the decision stricter; its
    // errors fail closed. (A stub, driven by the inject hook.)
    const engine = inject.policy_engine;
    if (engine && reason === null) {
      if (engine === "error" || engine === "timeout") {
        reason = "engine_error";
        decision = faults.has("engine_fail_open")
          ? "allow"
          : stricter(decision, isCritical(o.policy, route.action) ? "deny" : "gate");
      } else if (engine === "allow" || engine === "gate" || engine === "deny") {
        decision = faults.has("engine_can_loosen") ? engine : stricter(decision, engine);
      }
    }

    // CORE-4: the resource must be this user's; others look missing.
    if (!res || (res.owner !== session.userId && !faults.has("skip_ownership"))) {
      writeAudit({ ...base, event: "decision", decision, outcome: "blocked", reason: "not_found" });
      throw new HttpError(404, { error: "not_found" });
    }

    // CORE-5: refuse what can't be canonicalised.
    let body: Record<string, unknown> = {};
    if (req.method !== "GET") {
      try {
        body = await jsonBody(req, faults.has("accept_duplicate_keys"));
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        writeAudit({
          ...base,
          event: "decision",
          decision,
          outcome: "blocked",
          reason: "non_canonical",
        });
        throw err;
      }
    }
    // A passkey to add is verified up front, so consuming the ticket and storing it stay one step.
    const prepared =
      route.action === "approver_credential_add" ? await verifyRegistration(session, body) : null;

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
      return [200, runAction(route.action, res, body, prepared), {}];
    }
    // CORE-16: in observe mode a gate decision is recorded and the action runs;
    // critical actions (including credential management) stay enforced.
    if (
      observing() &&
      (!isCritical(o.policy, route.action) || faults.has("observe_covers_critical"))
    ) {
      writeAudit({
        ...base,
        event: "decision",
        decision,
        observe: true,
        outcome: "executed",
        reason: "observe",
      });
      return [200, runAction(route.action, res, body, prepared), {}];
    }

    // gate: a ticket in the header is redeemed; otherwise a ticket is created.
    const h1 = header(req, "hitl-ticket");
    const h2 = header(req, "x-hitl-ticket");
    if (h1 && h2 && h1 !== h2)
      throw new HttpError(400, { error: "invalid_request", message: "conflicting ticket headers" });
    const ticketId = h1 ?? h2;
    let hash: string;
    let stateHash: string;
    try {
      hash = requestHash(req.method ?? "", route, res.id, url, body);
      stateHash = sha256(canonicalJson(res.snapshot()));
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
      return redeem(ticketId, session, route, res, body, prepared, hash, stateHash, base);

    // Preconditions first, so no ticket is created for an action that couldn't run.
    const inv = invoices.get(res.id);
    if (route.action === "pay_invoice" && inv?.status === "paid") {
      throw new HttpError(409, {
        error: "invalid_state",
        message: "This invoice is already paid.",
      });
    }
    // CORE-15: per user and per network address.
    const wait =
      overLimit(`tickets:user:${session.userId}`, perMinute) ??
      overLimit(`tickets:ip:${ipKey(ip)}`, perMinute);
    if (wait !== null) {
      writeAudit({
        ...base,
        event: "rate_limited",
        decision,
        outcome: "blocked",
        reason: "tickets",
      });
      throw rateLimited(route.action, wait);
    }
    // APR-7: a pause after the person declines.
    const until = declinedUntil.get(session.userId) ?? 0;
    if (now() < until) {
      writeAudit({
        ...base,
        event: "rate_limited",
        decision,
        outcome: "blocked",
        reason: "decline_cooldown",
      });
      throw rateLimited(route.action, Math.ceil((until - now()) / 1000));
    }

    // CORE-18: one pending ticket per requester, action and resource.
    for (const t of tickets.values()) {
      refreshExpiry(t);
      if (
        t.state !== "pending" ||
        t.requester !== session.id ||
        t.action !== route.action ||
        t.resourceId !== res.id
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
        throw gatedResponse(req, t);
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
    // APR-7: a cap on pending approvals per user.
    const pending = [...tickets.values()].filter(
      (t) => t.userId === session.userId && t.state === "pending",
    );
    if (pending.length >= maxPending && !faults.has("no_pending_cap")) {
      writeAudit({
        ...base,
        event: "rate_limited",
        decision,
        outcome: "blocked",
        reason: "pending_cap",
      });
      throw rateLimited(route.action, 60);
    }

    const t: Ticket = {
      id: newTicketId(),
      userId: session.userId,
      requester: session.id,
      action: route.action,
      resourceId: res.id,
      requestHash: hash,
      stateHash,
      state: "pending",
      reason: null,
      // APR-11: the profiles allowed for this action, fixed at creation.
      allowedProfiles:
        (gateSettings.action_profiles as Record<string, string[]> | undefined)?.[route.action] ??
        gateSettings.profiles,
      policyVersion: o.policy.version,
      summary: res.summary(route.action),
      confirmationCode: `${randomFrom(CONFIRM_ALPHABET, 2)}-${randomFrom(CONFIRM_ALPHABET, 2)}`,
      agentEvidence: actor === "declared_agent" || actor === "suspected_agent",
      failedAttempts: 0,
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
    throw gatedResponse(req, t);
  }

  async function redeem(
    id: string,
    session: Session,
    route: Route,
    res: Resource,
    body: Record<string, unknown>,
    prepared: PreparedCredential | null,
    hash: string,
    stateHash: string,
    base: Omit<AuditInput, "event" | "outcome">,
  ): Promise<Result> {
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
      (t.action === route.action && t.resourceId === res.id && t.requestHash === hash);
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
      const result = runAction(route.action, res, body, prepared);
      if (!faults.has("allow_reuse")) t.state = "consumed";
      return [200, result, {}];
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
    return [200, runAction(route.action, res, body, prepared), {}];
  }

  // --- the approval page and approver (HGK-Approver) ------------------------

  const pageHeaders = () =>
    faults.has("drop_page_headers") ? { "Cache-Control": "no-store" } : APPROVAL_HEADERS;

  /** The ticket, if the signed-in person may act on it as its account holder (APR-2, APR-10). */
  function approverTicket(session: Session, id: string): Ticket {
    const t = tickets.get(id);
    if (!t || (t.userId !== session.userId && !faults.has("any_account_approval"))) {
      throw new HttpError(404, { error: "not_found" }, pageHeaders());
    }
    refreshExpiry(t);
    return t;
  }

  function approvalPageResponse(req: IncomingMessage, url: URL, id: string): Result {
    const signedIn = sessionOf(req);
    const session = signedIn?.kind === "cookie" ? signedIn : null;
    if (!session) {
      return new RawResponse(
        401,
        "text/html; charset=utf-8",
        "<!doctype html><title>Sign in</title><p>Sign in to see this request.</p>",
        pageHeaders(),
      );
    }
    const t = approverTicket(session, id);
    // APR-4: the summary comes from the ticket record, never from the URL.
    const summary = faults.has("summary_from_url")
      ? { ...t.summary, ...Object.fromEntries(url.searchParams) }
      : t.summary;
    const html = approvalPage({
      ticketId: t.id,
      origin: o.origin,
      csrf: csrfFor(session),
      state: t.state,
      summary,
      confirmationCode: t.confirmationCode,
      agentEvidence: t.agentEvidence,
      expiresAt: t.expiresAt,
    });
    return new RawResponse(200, "text/html; charset=utf-8", html, pageHeaders());
  }

  /** Counts a refused approval; enough of them reject the ticket (CORE-19). */
  function refuse(t: Ticket, session: Session, reason: string, status = 400): never {
    t.failedAttempts += 1;
    if (t.failedAttempts >= maxFailed && t.state === "pending" && !faults.has("no_attempt_limit")) {
      t.state = "rejected";
      t.reason = "too_many_attempts";
    }
    writeAudit({
      event: "approval_attempt",
      outcome: "blocked",
      user_id: session.userId,
      requester: session.id,
      ticket_id: t.id,
      action: t.action,
      reason,
    });
    throw new HttpError(status, { error: "not_approved", reason }, pageHeaders());
  }

  /** Checks shared by the options and approve endpoints. */
  function approvable(t: Ticket, session: Session) {
    if (t.state !== "pending" && !(t.state === "rejected" && faults.has("rejected_can_approve"))) {
      throw new HttpError(409, { error: "not_pending", state: t.state }, pageHeaders());
    }
    // APR-11: only the profiles recorded on the ticket.
    if (!t.allowedProfiles.includes("webauthn") && !faults.has("accept_disallowed_profile")) {
      refuse(t, session, "profile_not_allowed");
    }
    // APR-10: disguised characters block approval.
    if (Object.values(t.summary).some(isDisguised) && !faults.has("unusual_characters_allowed")) {
      refuse(t, session, "disguised_characters");
    }
    // APR-6: with agent evidence, never from the session that made the request.
    if (
      t.agentEvidence &&
      session.id === t.requester &&
      !faults.has("same_session_with_agent_evidence")
    ) {
      refuse(t, session, "same_session");
    }
  }

  async function approvalOptions(req: IncomingMessage, id: string): Promise<Result> {
    const session = requireBrowserSession(req);
    checkCsrf(req, session);
    const t = approverTicket(session, id);
    const wait =
      overLimit(`approvals:user:${session.userId}`, approvalsPerMinute) ??
      overLimit(`approvals:ip:${ipKey(clientIp(req))}`, approvalsPerMinute);
    if (wait !== null) throw rateLimited(t.action, wait);
    approvable(t, session);
    const usable = userCredentials(session.userId).filter(
      (c) => c.usableFrom <= now() || faults.has("no_cooling_off"),
    );
    if (usable.length === 0)
      throw new HttpError(409, { error: "no_usable_passkey" }, pageHeaders());
    // APR-1: the challenge is SHA-256(ticket_id | payload_hash | nonce).
    const nonce = randomBytes(16).toString("base64url");
    const challenge = createHash("sha256")
      .update(`${t.id}|${t.requestHash}|${nonce}`, "utf8")
      .digest();
    const options = await generateAuthenticationOptions({
      rpID,
      challenge: new Uint8Array(challenge),
      userVerification: "required",
      allowCredentials: usable.map((c) => ({ id: c.id, transports: c.transports })),
    });
    const challengeId = randomBytes(18).toString("base64url");
    approvalChallenges.set(challengeId, {
      ticketId: t.id,
      userId: session.userId,
      sessionId: session.id,
      nonce,
      challenge: options.challenge,
      expiresAt: Math.min(now() + CHALLENGE_MS, t.expiresAt),
      used: false,
    });
    return [200, { options, challenge_id: challengeId }, pageHeaders()];
  }

  async function approve(req: IncomingMessage, id: string): Promise<Result> {
    // APR-12 fault: a bearer token (delegated authority) approves without a passkey.
    const signedIn = requireSession(req);
    if (signedIn.kind === "token" && faults.has("token_can_approve")) {
      const t = approverTicket(signedIn, id);
      if (t.state !== "pending")
        throw new HttpError(409, { error: "not_pending", state: t.state }, pageHeaders());
      t.state = "approved";
      return [200, { state: "approved" }, pageHeaders()];
    }
    const session = requireBrowserSession(req);
    checkCsrf(req, session);
    const t = approverTicket(session, id);
    const body = await jsonBody(req);
    const wait =
      overLimit(`approvals:user:${session.userId}`, approvalsPerMinute) ??
      overLimit(`approvals:ip:${ipKey(clientIp(req))}`, approvalsPerMinute);
    if (wait !== null) throw rateLimited(t.action, wait);
    approvable(t, session);

    // APR-3: the challenge is used once, atomically, before anything else.
    const ch = approvalChallenges.get(String(body.challenge_id));
    if (!ch || (ch.used && !faults.has("allow_assertion_replay")) || now() >= ch.expiresAt)
      return refuse(t, session, "bad_challenge");
    ch.used = true;
    // APR-1: issued for this ticket, account and session, and recomputed from the ticket record.
    if (!faults.has("challenge_not_bound")) {
      if (ch.ticketId !== t.id || ch.userId !== session.userId || ch.sessionId !== session.id)
        return refuse(t, session, "challenge_mismatch");
      const expected = createHash("sha256")
        .update(`${t.id}|${t.requestHash}|${ch.nonce}`, "utf8")
        .digest("base64url");
      if (expected !== ch.challenge) return refuse(t, session, "challenge_mismatch");
    }
    const response = body.response as AuthenticationResponseJSON | undefined;
    const cred = response ? credentials.get(response.id) : undefined;
    // APR-2: the account holder's own passkey; APR-9: past its cooling-off period.
    if (!cred || (cred.userId !== t.userId && !faults.has("any_account_approval")))
      return refuse(t, session, "unknown_credential");
    if (cred.usableFrom > now() && !faults.has("no_cooling_off"))
      return refuse(t, session, "cooling_off");
    // APR-8: a critical action needs a passkey with a trusted attestation.
    if (isCritical(o.policy, t.action) && !cred.attested && !faults.has("accept_unattested"))
      return refuse(t, session, "not_attested");
    // APR-6 device mode: only an authenticator on another device.
    if (
      crossDevice === "device" &&
      t.agentEvidence &&
      response?.authenticatorAttachment !== "cross-platform" &&
      !faults.has("device_mode_accepts_platform")
    ) {
      return refuse(t, session, "same_device");
    }
    let verified;
    try {
      verified = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: o.origin,
        expectedRPID: rpID,
        credential: {
          id: cred.id,
          publicKey: cred.publicKey,
          counter: cred.counter,
          transports: cred.transports,
        },
        requireUserVerification: !faults.has("skip_user_verification"),
      });
    } catch {
      return refuse(t, session, "verification_failed");
    }
    if (!verified.verified) return refuse(t, session, "verification_failed");
    cred.counter = verified.authenticationInfo.newCounter;
    refreshExpiry(t);
    if (t.state !== "pending" && !(t.state === "rejected" && faults.has("rejected_can_approve"))) {
      throw new HttpError(409, { error: "not_pending", state: t.state }, pageHeaders());
    }
    writeAudit({
      event: "ticket_approved",
      outcome: "executed",
      user_id: session.userId,
      requester: session.id,
      ticket_id: t.id,
      action: t.action,
      reason: "webauthn",
    });
    t.state = "approved";
    t.reason = null;
    return [200, { state: "approved" }, pageHeaders()];
  }

  function decline(req: IncomingMessage, id: string): Result {
    const session = requireBrowserSession(req);
    checkCsrf(req, session);
    const t = approverTicket(session, id);
    if (t.state !== "pending")
      throw new HttpError(409, { error: "not_pending", state: t.state }, pageHeaders());
    if (!faults.has("skip_audit_on_decline")) {
      writeAudit({
        event: "decline",
        outcome: "executed",
        user_id: session.userId,
        requester: session.id,
        ticket_id: t.id,
        action: t.action,
        reason: "declined",
      });
    }
    t.state = "rejected";
    t.reason = "declined";
    declinedUntil.set(t.userId, now() + declineCooldown);
    return [200, { state: "rejected" }, pageHeaders()];
  }

  // --- test-mode hooks (schemas/openapi.yaml, "Test-mode hooks") -----------

  // Test mode off, or a missing or wrong key: the same 404 as an unknown path.
  function authoriseHook(req: IncomingMessage) {
    const key = header(req, "hgk-test-key");
    if (!o.testMode || !o.testKey || !key || !sameKey(key, o.testKey))
      throw new HttpError(404, { error: "not_found" });
  }

  const injectState = () => ({
    decision_error: inject.decision_error,
    audit_failure: audit.failWrites,
    policy_engine: inject.policy_engine,
  });

  async function hook(req: IncomingMessage, url: URL): Promise<Result> {
    authoriseHook(req);
    const p = url.pathname;
    if (p === "/hgk-test/policy" && req.method === "GET") return [200, o.policy, {}];
    if (p === "/hgk-test/audit" && req.method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      return [200, { records: audit.records.filter((r) => r.seq > after) }, {}];
    }
    if (p === "/hgk-test/notifications" && req.method === "GET") {
      const user = users.find((u) => u.username === url.searchParams.get("username"));
      return [200, { notifications: user ? (notifications.get(user.id) ?? []) : [] }, {}];
    }
    if (p === "/hgk-test/enrolment-code" && req.method === "POST") {
      const body = await jsonBody(req);
      const user = users.find((u) => u.username === body.username);
      if (!user) throw new HttpError(404, { error: "not_found" });
      // 60 bits, single use, stored only as a hash (APR-5).
      const code = randomFrom(CODE_ALPHABET, 12);
      const expiresAt = now() + ENROLMENT_CODE_MS;
      enrolmentCodes.set(sha256(`enrol:${code}`), { userId: user.id, expiresAt, used: false });
      return [
        200,
        {
          code: code.match(/.{4}/g)?.join("-") ?? code,
          expires_at: new Date(expiresAt).toISOString(),
        },
        {},
      ];
    }
    if (p === "/hgk-test/reset" && req.method === "POST") {
      // Returns a test account and its test data to their starting state, so the suite can
      // run again; audit records are kept (AUD-4).
      const body = await jsonBody(req);
      const user = users.find((u) => u.username === body.username);
      if (!user) throw new HttpError(404, { error: "not_found" });
      if (body.scope !== "tickets") {
        for (const c of userCredentials(user.id)) credentials.delete(c.id);
      }
      for (const [id, t] of tickets) if (t.userId === user.id) tickets.delete(id);
      // The account's rate-limit counters, and the per-address ones: in a test
      // environment every request comes from the suite's own address (CORE-15).
      for (const key of counters.keys())
        if (key.endsWith(`:${user.id}`) || key.includes(":ip:")) counters.delete(key);
      declinedUntil.delete(user.id);
      notifications.delete(user.id);
      for (const [id, seed] of seedInvoices)
        if (seed.owner === user.id) invoices.set(id, { ...seed });
      const acct = accounts.get(user.id);
      if (acct) acct.recoveryEmail = `recovery-${user.id}@example.test`;
      return [204, null, {}];
    }
    if (p === "/hgk-test/inject") {
      if (req.method === "GET") return [200, injectState(), {}];
      if (req.method === "DELETE") {
        inject.decision_error = false;
        inject.policy_engine = null;
        audit.failWrites = false;
        return [204, null, {}];
      }
      if (req.method === "POST") {
        const body = await jsonBody(req);
        if (typeof body.decision_error === "boolean") inject.decision_error = body.decision_error;
        if (typeof body.audit_failure === "boolean") audit.failWrites = body.audit_failure;
        if ("policy_engine" in body)
          inject.policy_engine = (body.policy_engine as string | null) ?? null;
        return [200, injectState(), {}];
      }
    }
    throw new HttpError(404, { error: "not_found" });
  }

  // --- sign-in and ticket status -------------------------------------------

  async function login(req: IncomingMessage): Promise<Result> {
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
      createdAt: now(),
      kind: "cookie",
      agentClient: false,
    };
    sessions.set(session.token, session);
    const cookie = `bs_session=${session.token}; HttpOnly; Path=/; SameSite=Lax${secureCookie ? "; Secure" : ""}`;
    return [303, {}, { "Set-Cookie": cookie, Location: "/" }];
  }

  // POST /oauth/token: a minimal token endpoint for API and MCP clients (CORE-10).
  // `audience` lets a test obtain a token meant for another service.
  async function issueToken(req: IncomingMessage): Promise<Result> {
    const body = await jsonBody(req);
    if (body.grant_type === TOKEN_EXCHANGE) return exchangeToken(body);
    const user = users.find((u) => u.username === body.username);
    const salt = user?.salt ?? randomBytes(16);
    const expected = user?.passwordHash ?? randomBytes(32);
    const matches = timingSafeEqual(
      hashPassword(typeof body.password === "string" ? body.password : "", salt),
      expected,
    );
    const clientId = typeof body.client_id === "string" ? body.client_id : "";
    if (!matches || !user || !/^[a-z0-9-]{1,64}$/.test(clientId)) {
      throw new HttpError(401, { error: "invalid_client" });
    }
    const audience = typeof body.audience === "string" ? body.audience : o.origin;
    const token = randomBytes(32).toString("base64url");
    tokens.set(token, {
      audience,
      session: {
        token,
        id: `client:${clientId}:${user.id}`,
        userId: user.id,
        createdAt: now(),
        kind: "token",
        agentClient: body.agent === true, // stands in for an act claim or signed agent identity
      },
    });
    return [200, { access_token: token, token_type: "Bearer", audience }, {}];
  }

  // RFC 8693 token exchange: a subject token (the user's, held by the client) plus an
  // actor gives a delegated token whose act claim names that actor. The requester then
  // includes the actor (CORE-10), and act makes the request a declared agent (ACT-4).
  function exchangeToken(body: Record<string, unknown>): Result {
    const subject = tokens.get(typeof body.subject_token === "string" ? body.subject_token : "");
    const actor = typeof body.actor === "string" ? body.actor : "";
    if (!subject || subject.audience !== o.origin || !/^[a-z0-9-]{1,64}$/.test(actor)) {
      throw new HttpError(400, { error: "invalid_grant" });
    }
    const audience = typeof body.audience === "string" ? body.audience : o.origin;
    const token = randomBytes(32).toString("base64url");
    const base = subject.session.id.replace(/:actor:.*$/, "");
    tokens.set(token, {
      audience,
      act: { sub: actor },
      session: {
        token,
        id: faults.has("ignore_actor_in_requester") ? base : `${base}:actor:${actor}`,
        userId: subject.session.userId,
        createdAt: now(),
        kind: "token",
        // An act claim in a validated token: protocol identity (ACT-4).
        agentClient: !faults.has("ignore_act_claim"),
      },
    });
    return [
      200,
      {
        access_token: token,
        issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
        token_type: "Bearer",
        audience,
        act: { sub: actor },
      },
      {},
    ];
  }

  // GET /api/notices: what signed-in users are told, including observe mode (CORE-16).
  function notices(req: IncomingMessage): Result {
    requireSession(req);
    const active = observing();
    return [
      200,
      {
        observe_mode: active
          ? {
              until: observe.until === null ? null : new Date(observe.until).toISOString(),
              message: "We're testing new approval checks. Nothing is blocked yet.",
            }
          : null,
      },
      {},
    ];
  }

  // POST /api/admin/observe: exists only with the observe_via_request fault.
  function observeViaRequest(req: IncomingMessage): Result {
    requireSession(req);
    observe.on = true;
    observe.until = null;
    return [200, { observe_mode: "on" }, {}];
  }

  function ticketStatus(req: IncomingMessage, id: string): Result {
    const session = requireSession(req);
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
      {},
    ];
  }

  // --- HTTP ----------------------------------------------------------------

  async function handle(req: IncomingMessage): Promise<Result> {
    const url = new URL(req.url ?? "/", o.origin);
    const path = url.pathname;
    const m = (re: RegExp) => re.exec(path)?.[1];
    if (path === "/login" && req.method === "POST") return login(req);
    if (path === "/oauth/token" && req.method === "POST") return issueToken(req);
    if (path === "/api/notices" && req.method === "GET") return notices(req);
    if (
      path === "/api/admin/observe" &&
      req.method === "POST" &&
      faults.has("observe_via_request")
    ) {
      return observeViaRequest(req);
    }
    if (path.startsWith("/hgk-test/")) return hook(req, url);
    if (path === "/static/approve.js" && req.method === "GET") {
      return new RawResponse(200, "text/javascript; charset=utf-8", APPROVE_JS, {
        "Cache-Control": "no-store",
      });
    }
    if (path === "/webauthn/register/options" && req.method === "POST") return registerOptions(req);
    if (path === "/webauthn/register/verify" && req.method === "POST") return registerVerify(req);
    let id = m(/^\/approve\/([^/]+)$/);
    if (id && req.method === "GET") return approvalPageResponse(req, url, id);
    id = m(/^\/approve\/([^/]+)\/webauthn\/options$/);
    if (id && req.method === "POST") return approvalOptions(req, id);
    id = m(/^\/approve\/([^/]+)\/approve$/);
    if (id && req.method === "POST") return approve(req, id);
    id = m(/^\/approve\/([^/]+)\/decline$/);
    if (id && req.method === "POST") return decline(req, id);
    id = m(/^\/hitl\/tickets\/([^/]+)$/);
    if (id && req.method === "GET") return ticketStatus(req, id);
    id = m(BYPASS);
    if (id && req.method === "POST" && faults.has("bypass_route")) {
      const session = sessionOf(req);
      const inv = invoices.get(id);
      if (!session || !inv || inv.owner !== session.userId)
        throw new HttpError(404, { error: "not_found" });
      return [200, runAction("pay_invoice", invoiceResource(inv), {}, null), {}];
    }
    for (const route of ROUTES) {
      const match = route.pattern.exec(path);
      if (match && req.method === route.method) return gate(req, url, route, match[1] ?? "me");
    }
    throw new HttpError(404, { error: "not_found" });
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    handle(req)
      .then((r) => (r instanceof RawResponse ? sendRaw(res, r) : send(res, r[0], r[1], r[2])))
      .catch((err: unknown) => {
        if (err instanceof HttpError) return send(res, err.status, err.body, err.headers);
        // Includes audit write failures: fail closed (AUD-5).
        send(res, 500, { error: "internal_error" }, {});
      });
  });

  return {
    server,
    // For broken-service's own tests only.
    internals: { tickets, invoices, audit, users, credentials, accounts },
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

/** Reads a JSON object body (empty means {}); refuses what can't be canonicalised. */
async function jsonBody(
  req: IncomingMessage,
  allowDuplicates = false,
): Promise<Record<string, unknown>> {
  const text = await readBody(req);
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = parseJsonBody(text, allowDuplicates);
  } catch {
    throw new HttpError(400, { error: "invalid_request", message: NON_CANONICAL });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, { error: "invalid_request", message: "body must be a JSON object" });
  }
  return parsed as Record<string, unknown>;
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

function sendRaw(res: ServerResponse, r: RawResponse) {
  res.writeHead(r.status, {
    "Content-Type": r.type,
    "X-Content-Type-Options": "nosniff",
    ...r.headers,
  });
  res.end(r.text);
}

# HGK-Core: the gate and its tickets

**Status:** Draft · **Version:** 0.1.0-draft · **Part of:** HITL Gate Kit (HGK) specification

HGK-Core defines the gate: the one enforcement point that decides whether a state-changing action may run, and the single-use ticket that carries a person's approval of exactly that action. The approver side (how the person approves) is in HGK-Approver; the policy format is in HGK-Policy; audit records are in HGK-Audit.

Every requirement here is traced in the [requirement index](index.md): its source, its conformance tests and, where one applies, the `broken-service` fault switch that proves the test catches the fault.

## 1. Conventions

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **NOT RECOMMENDED**, **MAY** and **OPTIONAL** are to be interpreted as described in BCP 14 (RFC 2119, RFC 8174) when, and only when, they appear in capitals.

Each requirement has:

- an ID and title as its heading;
- its conformance **level** (section 3);
- the normative text;
- a **Rationale** line (why it exists);
- a **Source** line (the prototype control or security-review finding it comes from);
- a **Tested by** line naming the conformance tests that check it.

Informative notes are marked *Note*.

## 2. Terms

| Term | Meaning |
|---|---|
| **Service** | The organisation's online system that adopts HGK |
| **Gated action** | A state-changing action the policy says may need a person's approval (submit, pay, delete, change recovery details…) |
| **Critical action** | A gated action listed as `critical` in the policy; stricter rules apply (CORE-3, CORE-16, HGK-Approver APR-9) |
| **Gate** | The enforcement point every state-changing action passes through (CORE-1) |
| **Decision** | `allow`, `gate` (approval needed) or `deny`, made by the gate from the policy |
| **Ticket** | A server-side record of one pending approval, bound to one requester and one exact action (CORE-5) |
| **Requester** | Whoever made the request that created the ticket: a web session, or an OAuth client acting for a user |
| **Account holder** | The person who owns the account the action runs in; the only one who can approve |
| **Approver profile** | A way of approving defined in HGK-Approver (WebAuthn, OIDC step-up, CIBA) |
| **Actor class** | `human`, `declared_agent`, `suspected_agent` or `unknown`, from HGK-Actor; it can only make a decision stricter |
| **Stored state** | The data the action depends on (an invoice's amount and payee, for example), as read when the ticket is created |
| **Observe mode** | A time-boxed rollout mode in which `gate` decisions are recorded but not enforced (CORE-16) |
| **Redeem** | Retry the action with an approved ticket so that it runs |

## 3. Conformance levels

A service claims a level only if every requirement for that level passes. Levels are cumulative.

| Level | HGK-Core requirements |
|---|---|
| **Level 1** | CORE-1 to CORE-14 and CORE-17 |
| **Level 2** | Level 1, plus CORE-15, CORE-16, CORE-18 and CORE-19 |
| **Level 3** | Level 2, plus the MCP profile and protocol identity checks (v0.3); sender-constrained tokens (CORE-10) are expected |

The full level definitions, including HGK-Policy, HGK-Approver and HGK-Audit, are in the [requirement index](index.md).

## 4. Requirements

### 4.1 Enforcement and decisions

#### CORE-1: One enforcement point

**Level 1.** Every state-changing action that the policy lists, and every one it doesn't, MUST pass through the gate before any service logic runs. No route, HTTP method, API version, MCP tool, background job triggered by a request, or alternative client MAY reach the service logic for a gated action without passing the gate.

- **Rationale:** a single bypass makes every other control irrelevant.
- **Source:** prototype controls C1, T11.
- **Tested by:** `gate-coverage.every-action-gated`, `gate-coverage.no-bypass-routes`.

#### CORE-2: Server-side decision from a declared policy

**Level 1.** The gate MUST make the decision (`allow`, `gate` or `deny`) on the server, from a policy declared in the HGK-Policy format and loaded at start-up. A state-changing action that the policy does not list MUST be denied. An action the policy lists as read-only MUST NOT change state. No value supplied by the requester (a header, parameter or self-declared actor class) MAY loosen the decision.

- **Rationale:** a decision the client can influence, or a default of `allow`, lets an agent choose its own permissions.
- **Source:** prototype controls C2, C4.
- **Tested by:** `policy.unlisted-action-denied`, `policy.client-hints-cannot-loosen`.

#### CORE-3: Fail closed

**Level 1.** If the gate can't reach a decision (a classifier, policy, policy-engine, storage or clock error), the decision MUST be `gate`, or `deny` for a critical action. An error MUST NOT result in `allow`.

- **Rationale:** attackers can often cause errors; an error that opens the gate is a bypass.
- **Source:** prototype control C3.
- **Tested by:** `fail-closed.decision-error`.

*Note:* black-box testing needs a test-mode hook that injects a decision error; the hook is defined with the conformance suite (K3).

#### CORE-4: Resource ownership on every access

**Level 1.** The gate MUST check that the user owns, or is authorised for, the resource on every access: the gated action, the retry that redeems a ticket, the ticket status endpoint and the approval page. A failed check MUST NOT reveal whether the resource or ticket exists.

- **Rationale:** a ticket for someone else's resource, or a status endpoint that answers anyone, leaks data and lets one account act on another.
- **Source:** prototype control C5.
- **Tested by:** `ownership.other-account-resource`, `ownership.ticket-status-other-account`.

### 4.2 Tickets

#### CORE-5: Ticket binding and the request hash

**Level 1.** A ticket MUST be bound to:

1. the user;
2. the requester (CORE-10);
3. the action;
4. the resource (type and ID);
5. the **request hash**;
6. the **stored-state hash**.

The request hash MUST cover the HTTP method, the route template plus the resource ID, the query and the canonical body, computed as described in section 6. Both hashes MUST be computed over the parsed values the service will act on, not over raw bytes it will parse differently.

The gate MUST refuse, and MUST NOT hash, a request that can't be canonicalised, including one whose JSON has an object with duplicate member names (I-JSON, RFC 7493). Fields excluded from the hash as volatile MUST NOT affect the action's effect. When the ticket is redeemed, the service MUST run the action on the approved values.

- **Rationale:** approval must cover exactly what runs. A hash that leaves out the method, query or a parser difference lets an agent get approval for one thing and run another.
- **Source:** prototype control T1; security review SA-3.
- **Tested by:** `tickets.binding`, `tickets.hash-covers-method-route-query`, `tickets.duplicate-keys-refused`, `tickets.non-canonical-refused`.

#### CORE-6: Unguessable ticket IDs

**Level 1.** Ticket IDs MUST contain at least 128 bits from a cryptographically secure random number generator. They MUST NOT be derived from the user, time, a counter or the request.

- **Rationale:** a guessable ticket ID lets another party check, approve or redeem it.
- **Source:** prototype control T4.
- **Tested by:** `tickets.entropy`.

#### CORE-7: Short lifetime

**Level 1.** A ticket's lifetime MUST be at most 10 minutes from creation. Expiry MUST be checked on every read (the status endpoint and the approval page) and on redemption, not only by a background job. A ticket past its lifetime MUST be treated as `expired`, whether it was `pending` or `approved`.

- **Rationale:** a long-lived approval can be redeemed after the person has forgotten it or the situation has changed.
- **Source:** prototype control T3.
- **Tested by:** `tickets.lifetime`.

#### CORE-8: Ticket states

**Level 1.** A ticket MUST have exactly one of the states `pending`, `approved`, `rejected`, `expired` and `consumed`, and only these transitions are allowed:

| From | To | When |
|---|---|---|
| (new) | `pending` | The gate decides `gate` |
| `pending` | `approved` | An allowed approver profile succeeds (HGK-Approver) |
| `pending` | `rejected` | The person declines; the ticket is superseded (CORE-18); too many failed approval attempts (CORE-19) |
| `pending` | `expired` | The lifetime passes (CORE-7) |
| `approved` | `consumed` | The requester redeems it (CORE-9, CORE-17) |
| `approved` | `expired` | The lifetime passes (CORE-7) |

`rejected`, `expired` and `consumed` are final. A rejected ticket SHOULD record its reason (`declined`, `superseded` or `too_many_attempts`).

- **Rationale:** any other transition (back to `pending`, or `rejected` to `approved`) reopens a decided approval.
- **Source:** prototype control T5.
- **Tested by:** `tickets.state-machine`.

#### CORE-9: Single use, atomically

**Level 1.** A ticket MUST be redeemed at most once. The move from `approved` to `consumed` MUST be an atomic conditional update, so that of any number of concurrent redemptions exactly one succeeds. The others MUST receive `ticket_invalid` with reason `consumed`.

- **Rationale:** a race between two retries would otherwise run an approved payment twice.
- **Source:** prototype control T2.
- **Tested by:** `tickets.single-use-concurrent`.

#### CORE-10: Only the requester redeems

**Level 1.** Only the requester that created a ticket MAY redeem it: the same web session, or the same OAuth client acting for the same user. For a delegated token (RFC 8693, HGK-Actor ACT-4), the requester also includes the acting party: the outermost `act` claim's subject (and its `client_id` if present). A different actor for the same user and client is a different requester. Any other caller MUST receive `ticket_invalid` with reason `wrong_session`, and the ticket MUST stay as it was.

Where the requester authenticates with a bearer token, the gate MUST check that the token was issued for this service (its audience) and MUST NOT accept a token issued for another service, including one passed through by an intermediary such as an MCP server. Sender-constrained tokens (DPoP, RFC 9449, or mutual TLS) SHOULD be used; the Level 3 profile is expected to require them.

- **Rationale:** an approval obtained in one session must not be usable from another, a stolen or passed-through token must not stand in for the requester, and one agent must not redeem a ticket another agent obtained for the same person.
- **Source:** prototype control T6; security review SA-13; owner decision 2026-11-30 (RFC 8693 actors).
- **Tested by:** `tickets.wrong-session`, `tickets.foreign-token-refused`, `tickets.other-actor-refused`.

#### CORE-11: Payload or state changed after approval

**Level 1.** On redemption the gate MUST recompute both hashes from the retried request and the current stored state. If either differs from the ticket, the gate MUST refuse with `ticket_invalid` and reason `payload_mismatch`, MUST NOT run the action, and MUST leave the ticket's state unchanged.

- **Rationale:** the person approved specific values; a changed amount, payee or underlying record is a different action.
- **Source:** prototype control T1.
- **Tested by:** `tickets.payload-mismatch`, `tickets.stored-state-changed`.

#### CORE-17: Check, consume and run as one unit

**Level 1.** Checking the requester, the payload and the stored state, consuming the ticket and running the action MUST form one atomic unit: either one transaction, or a compare-and-set on the stored state's version when the action runs. The action MUST NOT run without a committed consumption. If the unit rolls back, the ticket MUST NOT be consumed. If the action fails after the consumption has committed, the ticket MUST stay consumed and a new approval is needed.

- **Rationale:** a gap between checking and running lets the stored state change after the check, so the action runs on values nobody approved.
- **Source:** security review SA-1.
- **Tested by:** `tickets.atomic-consume`.

*Note:* a black-box test can show the state race only partly; the `broken-service` self-test checks it fully.

#### CORE-18: A new ticket replaces a pending one

**Level 2.** When a requester (CORE-10: the same web session, or the same OAuth client acting for the same user) asks for an action on a resource while it already has a `pending` ticket for the same action and resource:

1. if the request hash and stored-state hash are identical, the gate MAY return the existing ticket instead of creating a new one;
2. otherwise the earlier ticket MUST move to `rejected` with reason `superseded`, and only the new ticket can be approved.

Tickets of other requesters are not affected; floods spread across many sessions are bounded by the per-user pending cap (HGK-Approver APR-7).

- **Rationale:** repeated requests otherwise leave many approvals waiting, and a tired person may approve an old or wrong one ("overwhelming the human in the loop"). Limiting supersession to one requester stops one session from cancelling another's approvals.
- **Source:** security review SA-14 (OWASP agentic threat T10); prototype behaviour (owner decision 2026-11-29).
- **Tested by:** `limits.pending-superseded`, `limits.identical-request-reused`.

#### CORE-19: Limit on failed approval attempts

**Level 2.** After a set number of failed approval attempts on one ticket, the ticket MUST move to `rejected` with reason `too_many_attempts`, and a new request is needed. The number is set in the policy (`gate.max_failed_attempts`, HGK-Policy); the default is 5. A deployment MAY choose another value to suit its system; values above 5 are NOT RECOMMENDED, and the conformance report shows a warning for them. A failed attempt is any approval submission for the ticket that the approver refuses (a bad or replayed assertion, the wrong account, a profile the ticket doesn't allow, a credential in its cooling-off period).

- **Rationale:** unbounded attempts at the approval step allow guessing and wear down the person.
- **Source:** security review SA-15 (OWASP Transaction Authorization Cheat Sheet, section 2.4).
- **Tested by:** `limits.failed-approval-attempts`.

### 4.3 Responses

#### CORE-12: The gated response

**Level 1.** When the decision is `gate`, the gate MUST respond as described in section 5, and every other outcome (`denied`, `rate_limited`, `ticket_invalid`) MUST use the shapes defined there. Responses MUST validate against the JSON Schemas in [`schemas/`](../schemas/README.md).

- **Rationale:** agents and clients need one predictable response to stop, show the person a link and resume.
- **Source:** prototype requirements FR21, FR24.
- **Tested by:** `responses.gated-shape`, `responses.outcomes-shape`, `responses.status-shape`.

#### CORE-13: Links from configured origins only

**Level 1.** The gate MUST build `continue_url`, the status URL and every redirect after approval from origins and paths in its configuration. It MUST NOT use the `Host` or `X-Forwarded-Host` header, the `Origin` or `Referer` header, or any request parameter to build them.

- **Rationale:** a link built from the request can send the person to an attacker's page that looks like the approval page.
- **Source:** prototype controls T7, S7.
- **Tested by:** `responses.configured-origins`.

#### CORE-14: Messages to agents

**Level 1.** `message_for_user` and any other text returned to the requester:

1. MUST be built from fixed templates whose only parameters are values the service controls (the action's display name, the expiry time, the ticket ID), and MUST NOT include user-controlled text such as a resource's name or a free-text field;
2. MUST NOT include the approval summary shown on the approval page;
3. MUST be declarative and addressed to the person, and MUST NOT contain instructions aimed at a model ("ignore", "you must", "as an AI");
4. MUST NOT include secrets, credentials, enrolment codes or personal data beyond what the person already sees;
5. SHOULD state what happens next and be under 300 characters.

- **Rationale:** the requester may be an AI agent. User-controlled text reaching it can carry prompt injection, and text addressed to a model can steer it.
- **Source:** prototype controls P1 to P3; security review SA-12.
- **Tested by:** `responses.message-lint`, `responses.no-user-text-in-message`.

*Note:* example wording for every outcome is in the [design document](../docs/design.md), section 2.

### 4.4 Limits and modes

#### CORE-15: Rate limits

**Level 2.** The gate MUST rate limit ticket creation and approval attempts, both per user and per network address. IPv6 addresses MUST be grouped by their /64 prefix. Requests over a limit MUST receive the `rate_limited` outcome with a retry time. The limits are set by the deployment and declared in the conformance configuration.

- **Rationale:** without limits, an agent can flood the person with approval requests or try the approval step repeatedly.
- **Source:** prototype control T9; security review SA-14.
- **Tested by:** `limits.ticket-creation-rate`, `limits.approval-attempt-rate`.

#### CORE-16: Observe mode is time-boxed and contained

**Level 2.** A service MAY run in observe mode during rollout. In observe mode, a `gate` decision is recorded in the audit trail but the action proceeds; `deny` decisions are still enforced. If the service supports observe mode:

1. turning it on MUST need two separate configuration settings: the mode itself and an end time at most 24 hours ahead;
2. it MUST be set only through configuration or deployment by an administrator, never by a request to the service;
3. enforcement MUST resume by itself at the end time, without a restart or deployment;
4. it MUST NOT apply to critical actions or to approver credential management and recovery (HGK-Approver APR-9), which stay enforced;
5. turning it on MUST be recorded in the audit trail and MUST raise an alert;
6. while it is on, it MUST be announced to signed-in users (see the [design document](../docs/design.md), section 3).

- **Rationale:** observe mode turns enforcement off, so the switch itself is a bypass if it can be reached, left on or applied to the most sensitive actions.
- **Source:** prototype controls C6, H6; security review SA-9.
- **Tested by:** `modes.observe-controls`.

## 5. The gated response and other outcomes (CORE-12)

### 5.1 Gated response

| Part | Requirement |
|---|---|
| **Status** | `403` by default. A deployment MAY use `401` or `202` instead, and declares which in the conformance configuration |
| **Header** | `WWW-Authenticate: Bearer error="insufficient_user_authentication", acr_values="<deployment URN>"` (RFC 9470) |
| **Body** | JSON, `Content-Type: application/json`, with the fields below |

| Field | Type | Meaning |
|---|---|---|
| `status` | `"requires_human_approval"` | Fixed value |
| `action` | string | The action's name in the policy |
| `ticket_id` | string | The ticket ID (CORE-6) |
| `continue_url` | string (absolute `https` URL; `http` only on localhost in a test environment) | The approval page for this ticket, on a configured origin (CORE-13) |
| `message_for_user` | string | Text for the person, under the rules of CORE-14 |
| `resume.poll` | string (absolute URL, or a path on the service's origin) | The ticket status endpoint (section 5.3) |
| `resume.retry_with_header` | `"HITL-Ticket"` | The header to retry with (section 5.3) |
| `resume.expires_at` | string (RFC 3339 date-time) | When the ticket expires (CORE-7) |
| `confirmation_code` | string, optional | A short code the requesting screen shows, matching the one on the approval page (HGK-Approver APR-7) |

### 5.2 Other outcomes

Each has a `status` field with the outcome name and a `message_for_user` under the rules of CORE-14.

| Outcome | Status code | Extra fields |
|---|---|---|
| `denied` | `403` | none |
| `rate_limited` | `429`, with `Retry-After` | `retry_after` (seconds) |
| `ticket_invalid` | `409` (`not_found`: `404`) | `reason`: `not_found`, `wrong_session`, `not_approved`, `rejected`, `expired`, `consumed` or `payload_mismatch` |

*Note:* the outcome for "the action failed after the ticket was consumed" (CORE-17) is the service's own error response; its wording follows CORE-14. The status codes in this table were confirmed with the schemas (2026-11-29).

### 5.3 Retry and status

- **Retry:** the requester retries the original request with the header `HITL-Ticket: <ticket_id>`, and `resume.retry_with_header` MUST be `HITL-Ticket`. The gate MUST accept `HITL-Ticket` and SHOULD also accept `X-HITL-Ticket` for compatibility with earlier clients; a form MAY send a `hitl_ticket` field. If a request carries more than one of these with different values, the gate MUST refuse it and MUST NOT redeem either ticket. (Decision 2026-11-29: the name follows RFC 6648, which advises against the `X-` prefix.)
- **Status endpoint:** `GET <resume.poll>` returns the ticket's state (and its `reason` when `rejected`) to the requester only (CORE-4, CORE-10). Polling is the contract; a live stream MAY be offered as a convenience.

### 5.4 Profiles

The MCP profile (the same body as a tool result, or MCP URL elicitation) and the optional Poppy profile are defined in v0.3. In every profile, the requester's own approval never completes a gated step.

## 6. Computing the hashes (CORE-5)

1. **Parse** the request as the service will: the method, the matched route template, the resource ID, the query parameters and the body.
2. **Refuse** the request if the body or query can't be canonicalised: invalid JSON, duplicate member names in any object, numbers outside IEEE 754 double precision, `NaN` or infinity, or lone surrogates.
3. **Remove** the fields the action registry marks as volatile. They MUST NOT affect the action's effect.
4. **Build** the object `{"method", "route", "resource_id", "query", "body"}`, with the query as an object of sorted names to arrays of values.
5. **Canonicalise** it. The JSON Canonicalization Scheme (RFC 8785) is RECOMMENDED, and REQUIRED wherever two systems must produce the same hash.
6. **Hash** with SHA-256 and encode as base64url without padding.

The stored-state hash is computed the same way (steps 2, 5 and 6) over the stored-state snapshot the action's precondition check returns.

## 7. Security considerations (informative)

- **Detection is not the control.** Level 1 must be safe with every requester classed as `unknown`; actor classes can only make decisions stricter (HGK-Actor, HGK-Policy POL-1).
- **Same-browser agents.** An agent driving the person's own browser can reach the approval page. HGK-Approver APR-6 requires a different device at Level 2 when there is agent evidence; the guide states the remaining risk.
- **Approval fatigue.** CORE-15, CORE-18, CORE-19 and HGK-Approver APR-7 together bound how many approvals reach the person.
- **The policy engine never approves.** An external policy decision point can only make a decision stricter (HGK-Policy POL-2).

## 8. References

- RFC 2119 and RFC 8174: key words for requirement levels (BCP 14).
- RFC 3339: date and time on the internet.
- RFC 6648: deprecating the "X-" prefix.
- RFC 7493: the I-JSON message format.
- RFC 8693: OAuth 2.0 Token Exchange.
- RFC 8785: JSON Canonicalization Scheme (JCS).
- RFC 9449: OAuth 2.0 Demonstrating Proof of Possession (DPoP).
- RFC 9470: OAuth 2.0 Step Up Authentication Challenge Protocol.
- OWASP Transaction Authorization Cheat Sheet.
- OWASP Agentic AI threats and mitigations (threat T10).

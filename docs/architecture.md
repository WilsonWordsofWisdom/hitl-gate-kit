# HITL Gate Kit: Architecture

This document describes two things:

1. **The architecture the kit specifies:** how a conforming gate fits into an organisation's own system (sections 2-6).
2. **The architecture of the kit itself:** specification, conformance suite, guide and SDK, and how they relate (sections 1 and 7-10).

## 1. The four layers

Each layer can be used on its own.

| Layer | What it is | Who uses it | Release |
|---|---|---|---|
| **Specification (HGK)** | Requirements in RFC 2119 language, JSON Schemas, OpenAPI for the endpoints agents and approvers call | Developers, assessors | v1.0 |
| **Conformance suite** | Black-box HTTP and browser tests run as a Docker image against the adopter's test environment; JUnit, JSON and HTML report | Testers, assessors | v1.0 |
| **Implementation guide** | Threat model, choosing actions, generic integration patterns, rollout, testing (the conformance suite and the live-agent playbook), limitations | Everyone | v1.0 |
| **Reference SDK** (TypeScript) | `@hgk/*` packages extracted from the prototype | Node developers; a model for ports | v2.0 |

```mermaid
flowchart TB
  SPEC[Specification<br/>spec/ + schemas/]
  CONF[Conformance suite<br/>conformance/]
  GUIDE[Implementation guide<br/>guide/]
  SDK[Reference SDK<br/>packages/ - v2.0]
  BROKEN[broken-service<br/>examples/]
  PROTO[systemsideHITL prototype<br/>external repo]

  SPEC -- requirement IDs and schemas --> CONF
  SPEC -- normative text --> GUIDE
  SPEC -- implemented by --> SDK
  CONF -- must fail every fault in --> BROKEN
  CONF -- must pass Level 2 on --> PROTO
  CONF -- must pass Level 2 on --> SDK
  PROTO -- controls and evidence --> SPEC
  PROTO -- code extracted into --> SDK
```

## 2. How a gate fits into an organisation's system

```mermaid
flowchart LR
  subgraph Callers
    H[Person in a browser]
    BA[Browser agent]
    MA[MCP or API agent]
  end
  subgraph Your system
    R[Action endpoint<br/>submit, pay, delete...]
    G[HITL gate<br/>decision and enforcement point]
    P[(Policy<br/>actions x actor classes)]
    TS[(Ticket store<br/>single use, bound to payload)]
    AU[(Audit records)]
    A[Approval page<br/>on your own origin]
    S[Service logic]
  end
  subgraph Approver
    WA[WebAuthn passkey]
    IDP[Your identity provider<br/>OIDC step-up or CIBA]
  end
  H --> R
  BA --> R
  MA --> R
  R --> G
  G --> P
  G --> TS
  G --> AU
  G -- allow, or a valid approved ticket --> S
  G -- gate: approval needed, with ticket and link --> R
  H -- opens the link --> A
  A --> WA
  A --> IDP
  A -- approved --> TS
```

**Boundaries:**

- The gate sits **at the action boundary inside the system**, after authentication and before the service logic. It is not an edge product.
- The organisation keeps its own identity provider, sessions and database. The kit defines what the gate needs from them (section 7).
- An organisation with an existing policy decision point (OPA, Cedar, an AuthZEN service) can make the `allow / gate / deny` decision there. **Tickets and approval always stay in the gate; the policy engine never approves.** The engine can only make the decision stricter: the gate applies the stricter of the local policy and the engine's answer, calls the engine with authentication, and fails closed if it errors or times out (POL-2).

## 3. A gated action, end to end

```mermaid
sequenceDiagram
  autonumber
  participant C as Requester (agent or person)
  participant G as Gate
  participant T as Ticket store
  participant P as Person (account holder)
  participant AP as Approval page + approver
  participant S as Service logic

  C->>G: POST /applications/42/submit
  G->>G: classify actor, look up policy, check ownership
  G->>T: create ticket bound to user, action, resource,<br/>payload hash and stored-state hash
  G-->>C: 403 requires_human_approval<br/>WWW-Authenticate (RFC 9470), ticket_id, continue_url
  C-->>P: relays message_for_user and link
  P->>AP: opens continue_url (configured origin only)
  AP->>T: read summary and allowed profiles from the ticket record
  AP->>P: show origin, summary and confirmation code
  P->>AP: approve with an allowed profile and user verification<br/>(challenge bound to ticket and payload hash)
  AP->>T: pending → approved
  C->>G: retry with HITL-Ticket: <id>
  G->>G: canonicalise again (duplicate keys refused), recompute hashes
  Note over G,S: one atomic unit (CORE-17)
  G->>T: same requester? same payload and state? not expired?<br/>approved → consumed
  G->>S: run the action with the approved values
  S-->>G: result
  G-->>C: 200
  Note over G,T: every step writes an audit record
```

## 4. Requirements the specification defines

These IDs are proposals; each traces back to a prototype control or to a finding of the 2026-11-27 security review (SA-1 to SA-15, see [decisions.md](decisions.md)). The normative text is in [spec/](../spec/): [HGK-Core](../spec/HGK-Core.md), [HGK-Approver](../spec/HGK-Approver.md), [HGK-Policy](../spec/HGK-Policy.md), [HGK-Actor](../spec/HGK-Actor.md), [HGK-Audit](../spec/HGK-Audit.md) and [HGK-Rollout](../spec/HGK-Rollout.md), traced in the [requirement index](../spec/index.md). Where a summary here and the specification differ, the specification wins.

### 4.1 HGK-Core (normative)

| ID | Requirement (summary) | Prototype control |
|---|---|---|
| CORE-1 | Every state-changing action passes one enforcement point; no route or tool bypasses it | C1, T11 |
| CORE-2 | Decision (`allow`, `gate`, `deny`) made on the server from a declared policy; unlisted, non-read-only actions are denied | C2, C4 |
| CORE-3 | Fail closed: an error gives `gate` (or `deny` for critical actions), never `allow` | C3 |
| CORE-4 | Resource ownership checked on every access | C5 |
| CORE-5 | Ticket bound to user, action, resource, request hash and stored-state hash. The request hash covers the method, the route template plus resource ID, the query and the canonical body, computed over the parsed values the service will receive, in a deterministic canonical form (RFC 8785 recommended). Refused, never hashed: input that can't be canonicalised, and objects with duplicate member names (I-JSON, RFC 7493). Volatile fields excluded from the hash must not affect the action's effect; the service runs on the approved values | T1, SA-3 |
| CORE-6 | Ticket IDs carry at least 128 bits from a CSPRNG | T4 |
| CORE-7 | Lifetime at most 10 minutes, checked on read and on use | T3 |
| CORE-8 | States `pending → approved → consumed`; `pending → rejected / expired`; nothing else | T5 |
| CORE-9 | Used exactly once, atomically; concurrent attempts produce one winner | T2 |
| CORE-10 | Only the requester redeems (same web session, or same OAuth client plus user); others get `wrong_session`. For a delegated token (RFC 8693) the requester also includes the acting party (the outermost `act`), so one agent can't redeem another's ticket. Bearer tokens must be issued for this server (audience checked; no token passthrough); sender-constrained tokens (DPoP, RFC 9449, or mutual TLS) recommended, and expected at Level 3 | T6, SA-13, RFC 8693 |
| CORE-11 | Changed payload or stored state after approval gives `payload_mismatch` | T1 |
| CORE-12 | The gated response (section 4.2) | FR21, FR24 |
| CORE-13 | Approval links and redirects built from configured origins only | T7, S7 |
| CORE-14 | Messages to agents are declarative and addressed to the person; built from fixed templates with no user-controlled text; the approval summary is never returned to the agent; no model-directed instructions, no secrets | P1-P3, SA-12 |
| CORE-15 | Ticket creation and approval attempts rate limited per user and per network address (IPv6 grouped by /64) | T9, SA-14 |
| CORE-16 | Observe mode needs a second switch and an end time at most 24 h ahead; announced while on; enforcement resumes by itself. Set only through configuration or deployment, never by a request; never applies to `critical` actions or credential management (APR-9); turning it on is audited and alerted | C6, H6, SA-9 |
| CORE-17 | Checking the requester, payload and stored state, consuming the ticket and running the action form one atomic unit: one transaction, or a compare-and-set on the stored state's version when the action runs. The action never runs without a committed consumption. If the transaction rolls back, the ticket is not consumed; if the action fails after a committed consumption, the ticket stays consumed and a new approval is needed | SA-1 |
| CORE-18 | A new ticket from the same requester for the same action and resource replaces its earlier pending one, which moves to `rejected` (reason `superseded`); an identical pending request may be reused. Other requesters' tickets are untouched | SA-14 |
| CORE-19 | After a set number of failed approval attempts on a ticket (default 5, set in the policy; above 5 not recommended), the ticket moves to `rejected` (reason `too_many_attempts`) and the process restarts | SA-15 |

### 4.2 The gated response (CORE-12)

- **Status:** `403` by default; `401` or `202` allowed as a deployment choice.
- **Header:** `WWW-Authenticate: Bearer error="insufficient_user_authentication", acr_values="<deployment URN>"` (RFC 9470).
- **Body** (JSON Schema in `schemas/`): `status: "requires_human_approval"`, `action`, `ticket_id`, `continue_url`, `message_for_user`, `resume { poll, retry_with_header, expires_at }`.
- **Other outcomes:** `denied`, `rate_limited`, `ticket_invalid` with reason `not_found | wrong_session | not_approved | rejected | expired | consumed | payload_mismatch`.
- **Retry:** `HITL-Ticket: <id>` header; `X-HITL-Ticket` accepted for compatibility; forms may send `hitl_ticket`. Header name confirmed (decision 2026-11-29); the gated response names `HITL-Ticket`, and a request carrying both headers with different values is refused.
- **Status endpoint:** `GET <poll>` returns the ticket state to its requester only.
- **MCP profile:** the same body as a tool result, or MCP URL elicitation. Gated tools say so in their descriptions.
- **Poppy profile (optional):** the ticket maps to an `operation`; the agent's own approval never completes a gated step.

### 4.3 HGK-Approver

| ID | Requirement | Gap addressed |
|---|---|---|
| APR-1 | Approval cryptographically bound to this ticket and this payload hash | W2 |
| APR-2 | Approver is the ticket's account holder, with user verification | W1, W3 |
| APR-3 | An approval assertion can be used once | W2 |
| APR-4 | Approval page shows a summary from the ticket record, on the organisation's origin, and shows that origin prominently | T8, W4, SA-6 |
| APR-5 | A password alone can't enrol an approver credential. The first needs out-of-band proof through a channel the requesting agent can't read (for example an admin-issued code or identity proofing; never an email or SMS link alone); later ones need an existing credential | W12, H1, SA-4 |
| APR-6 (should; must at Level 2) | With agent evidence or suspected handover, approve on a different device or session; at Level 2 this is a must whenever there is agent evidence, because an agent driving the same browser can operate the approval page and the passkey prompt. Biometric user verification is preferred over a PIN the agent may have seen. The policy picks `session` mode (default: never the requesting session) or the stricter `device` mode (only a cross-device authenticator: WebAuthn hybrid or a security key). The approving device shows the ticket summary (APR-4) and uses a credential bound to the organisation's origin (WebAuthn on that device, or the platform's WebAuthn hybrid transport). Where the approval channel is not origin-bound (OIDC with a phishable method, CIBA push), apply the cross-device mitigations of the IETF cross-device security BCP: a confirmation code the person must match, approval started by the person, and a proximity check where possible | H2, H3, SA-6, SA-8 |
| APR-7 (should; cap must at Level 2) | Confirmation code on both screens; limit pending approvals (a must at Level 2); cool down after a decline; declines raise an alert, following CISA push-bombing guidance | H4, SA-14 |
| APR-8 (must at Level 2 for critical actions) | Critical actions are approved only with a credential whose attestation verifies against the service's declared trust anchors, so a software passkey an agent controls can't approve them; an accessible fallback route for people without an attested authenticator; test anchors trusted only in test mode | H5, owner decision 2026-12-03 |
| APR-9 | Credential management and recovery are gated: adding or removing an approver credential and changing recovery details are `critical` actions in every policy (POL-1). Recovery that leaves no approver credential falls back to the first-credential rule in APR-5. The account holder is notified on every registered channel when a credential is added or removed. A new credential should not approve tickets until a cooling-off period, set in the policy's gate settings, has passed | SA-4 |
| APR-10 | The approval page and its endpoints are hardened: only the ticket's account holder, signed in, can view a ticket; framing blocked (`frame-ancestors 'none'`); CSRF protection on approve and decline; approval-only cookies are `__Host-` and `SameSite=Strict`; a Content Security Policy; `Referrer-Policy: no-referrer` (the ticket ID is in the URL); `Cache-Control: no-store`. User-controlled values in the summary are escaped, and bidirectional-override and confusable characters are neutralised or flagged | T8, SA-7 |
| APR-11 | No approval-method downgrade: the ticket records, when created, the approver profiles the policy allows for its action and the policy version; an approval through any other profile is refused | SA-5 |
| APR-12 | Delegated authority never approves: no access token (including an RFC 8693 delegated token or one carrying `may_act`) can approve; approval endpoints refuse bearer-token-only requests; identity-provider profiles need a fresh authentication of the person | RFC 8693 adoption |

| Profile | Binding | Status |
|---|---|---|
| **WebAuthn** | Challenge `SHA-256(ticket_id "\|" payload_hash "\|" nonce)`, `userVerification: required`, origin and RP ID checked, credential belongs to the ticket's user | Stable (proven in the prototype) |
| **OIDC step-up** | `acr_values`, `max_age=0`, `nonce = base64url(SHA-256(ticket_id "\|" payload_hash "\|" server_nonce))`; verify signature, `iss`, `aud`, `nonce`, `acr`, `auth_time`. `acr` or `amr` (RFC 8176) must show a phishing-resistant method, and `auth_time` must be later than the ticket's `created_at`, so an existing single sign-on session can't approve. Carries one HGK `authorization_details` object (RFC 9396) for the ticket, pushed or signed, matched exactly on return, used once | Draft until validated with two identity providers |
| **CIBA with RAR** | `binding_message` with the confirmation code; `authorization_details`: one HGK object (type `urn:hgk:gated-action:v1`: ticket, payload hash, action, resource, summary), matched exactly on return | Draft (v3.0) |

### 4.4 HGK-Policy, HGK-Actor, HGK-Audit, HGK-Rollout

- **Policy (normative):** YAML or JSON with a JSON Schema: a `version`; `read_only` actions; per-action decisions for each actor class (`human`, `declared_agent`, `suspected_agent`, `unknown`); `critical` actions; gate settings (lifetime, allowed approver profiles per action, credential cooling-off period). Loaded at start-up, read-only; invalid policy stops start-up. AuthZEN mapping: subject = user plus actor class; action; resource = type plus ID; context = route and evidence.
  - **POL-1:** the start-up check refuses a policy in which, for any action that isn't read-only, the decision for `human`, `declared_agent` or `suspected_agent` is looser than the decision for `unknown` (strictness: `deny` > `gate` > `allow`). Actor classes come from evidence an agent may forge, so a class can make a decision stricter but never looser. The reserved actions `approver_credential_add`, `approver_credential_remove` and `recovery_change` (APR-9) must be listed as `critical`, and no actor class may `allow` them. (SA-2, SA-4)
  - **POL-2:** where an external policy decision point (an AuthZEN service, OPA, Cedar) is used, the gate applies the stricter of the local policy and the engine's answer; calls to the engine are authenticated; an engine error or timeout fails closed (CORE-3). (SA-10)
  - **Agent tokens scoped with `authorization_details` (RFC 9396, informative):** they can only make a decision stricter (an action outside them should be denied); they describe what an agent may ask for, never what the person approved (APR-12).
- **Actor (mostly informative; ACT-1 to ACT-4):** normative parts are the classes, the evidence precedence (protocol identity > self-declaration > behaviour score > default), **escalate-only** within a session, and detection **never loosens** a decision. Signals are informative, with an explicit warning that they may score 0 for modern agents. Where the service accepts OAuth 2.0 Token Exchange (RFC 8693) tokens, an `act` claim in a validated token makes the request `declared_agent`; `act` in an unvalidated token is ignored, and `may_act` never lowers a class or counts as approval (ACT-4).
- **Audit (normative, Level 2; AUD-1 to AUD-6):** a record for every decision, ticket change, approval, decline, redemption, denial and observe-mode decision. Never secrets, tokens, enrolment codes or assertions. Network addresses are stored as a keyed HMAC with a rotated key, never a plain hash (an IPv4 hash can be reversed). Records are tamper-evident (a hash chain or an append-only store). At Level 2 a failed audit write blocks the gated action. `evidence` is minimised, with data-protection and retention notes in the guide. (SA-11)
- **Rollout (informative):** observe (time-boxed) → tune → freeze → enforce. Detection rates only reported after the freeze.

## 5. Data model

The entities a conforming gate needs. The specification defines fields and invariants, not a database schema; `@hgk/postgres` (v2.0) gives one concrete schema.

```mermaid
erDiagram
  USER ||--o{ TICKET : "owns"
  USER ||--o{ APPROVER_CREDENTIAL : "enrols"
  TICKET ||--o| APPROVAL_CHALLENGE : "has one live"
  TICKET ||--o{ AUDIT_RECORD : "traced by"
  POLICY ||--o{ TICKET : "decides"

  TICKET {
    string id "≥128-bit random"
    string user_id
    string requester "session id; or OAuth client + user (+ outermost act, RFC 8693)"
    string action
    string resource "type + id"
    string payload_hash "method, route, query, canonical body"
    string state_hash "stored-state snapshot"
    string state "pending | approved | rejected | expired | consumed"
    list allowed_profiles "fixed at creation (APR-11)"
    string policy_version
    time created_at
    time expires_at "≤ 10 min"
  }
  APPROVAL_CHALLENGE {
    string ticket_id
    string nonce "single use, server stored"
    string profile "webauthn | oidc | ciba"
  }
  APPROVER_CREDENTIAL {
    string user_id
    string profile
    string enrolled_via "out-of-band proof | existing credential"
    time created_at
    time usable_from "after cooling-off (APR-9)"
  }
  AUDIT_RECORD {
    time ts
    string route
    string action
    string user_id
    string session_or_client
    string actor_class
    string evidence
    string decision
    string ticket_id
    string outcome
    string reason
    string policy_version
    string ip_hmac "keyed HMAC, rotated key (SA-11)"
    string ip_key_id
    string prev_hash "when chained (AUD-4)"
  }
  POLICY {
    string version
    list read_only
    map decisions "action x actor class"
    list critical
    map gate_settings
  }
```

**Ticket state machine (CORE-8):**

```mermaid
stateDiagram-v2
  [*] --> pending: gate decision
  pending --> approved: approver succeeds (APR-1..5, APR-9..11)
  pending --> rejected: person declines, superseded (CORE-18) or too many failed attempts (CORE-19)
  pending --> expired: lifetime passes
  approved --> consumed: requester redeems, atomic (CORE-9)
  approved --> expired: lifetime passes
  rejected --> [*]
  expired --> [*]
  consumed --> [*]
```

**State ownership:** the gate alone writes tickets and challenges. The approval page moves a ticket from `pending` only through the approver. The policy is read-only at runtime. Audit records are append-only.

## 6. Failure handling

| Failure | Behaviour |
|---|---|
| Classifier or policy error | Fail closed: `gate`, or `deny` for critical actions (CORE-3) |
| Invalid policy at start-up, including a POL-1 violation | Start-up stops |
| Payload can't be canonicalised (`NaN`, lone surrogates, non-JSON values, duplicate member names) | Request refused, never hashed (CORE-5) |
| Concurrent redemption | Atomic conditional update; one winner, others get `consumed` (CORE-9) |
| Stored state changes between check and execution | The compare-and-set or transaction fails; the action doesn't run (CORE-17) |
| Action fails after the ticket is consumed | Ticket stays consumed; a new approval is needed (CORE-17) |
| Approval through a profile the ticket doesn't allow | Refused; ticket stays `pending` (APR-11) |
| New approver credential used during its cooling-off period | Approval refused; account holder already notified (APR-9) |
| Requester loses its live status stream | Polling is the contract; streaming is a convenience |
| Approval storm | Rate limits (CORE-15), a new ticket replaces the pending one (CORE-18), pending-approval cap (APR-7); declines raise an alert |
| Repeated failed approval attempts | Ticket rejected after the policy's limit, default 5 (CORE-19) |
| Audit write fails | At Level 2, the gated action is blocked (HGK-Audit) |
| External policy engine errors or times out | Fail closed (POL-2, CORE-3) |
| Observe mode left on | Ends by itself at its end time, at most 24 h; never covers `critical` actions or credential management (CORE-16) |

## 7. Adopter ports (reference SDK, v2.0)

What an organisation supplies to `@hgk/core`. The specification describes the same needs in language-neutral terms for other stacks.

| Port | What it supplies |
|---|---|
| `ActionRegistry` | Per gated action: name, resource ID, a precondition check returning the stored-state snapshot and preview, volatile fields |
| `SessionAdapter` | User, session or client ID, sign-in method, an approval-only session for the approval page |
| `Storage` | Atomic conditional updates for tickets and challenges; rate-limit counters; audit records |
| `Approver` | One of the profiles in section 4.3 |
| `AuditSink` | Database, log pipeline or SIEM |
| `Clock` | Testable time |

```mermaid
flowchart LR
  core["@hgk/core<br/>policy, classifier framework, hash,<br/>ticket state machine, guard, responses"]
  webauthn["@hgk/webauthn"] --> core
  oidc["@hgk/oidc"] --> core
  pg["@hgk/postgres"] --> core
  express["@hgk/express"] --> core
  next["@hgk/next"] --> core
  signals["@hgk/signals<br/>advisory"] --> core
  mcp["@hgk/mcp"] --> core
```

`@hgk/core` depends only on platform crypto and a schema validator. No framework or database code.

## 8. Conformance suite

```mermaid
flowchart LR
  subgraph Docker image hgk-conformance
    RUN[Runner<br/>TypeScript + Playwright]
    DRV[Approver drivers<br/>webauthn-virtual, manual,<br/>oidc-mock stretch]
    MOCK[Mock IdP<br/>throwaway keys at start-up]
    REP[Reporter<br/>JUnit, JSON, HTML]
  end
  CFG[hgk.config.yaml<br/>base URL, two test accounts,<br/>gated actions, sign-in, driver]
  TGT[Target system<br/>TEST environment only]
  CFG --> RUN
  RUN --> DRV
  DRV --> MOCK
  RUN -- HTTP and browser --> TGT
  DRV -- approve tickets --> TGT
  RUN --> REP
```

- **Traceability:** `spec/index.md` (K2) is the single traceability record: requirement ID → source (prototype control or security-review finding) → conformance tests → `broken-service` fault switch. Each test names its requirement IDs, and the report links back to the index. The kit has no per-journey Gherkin files, because adopters' journeys differ while the gate's behaviour doesn't; `hgk.config.yaml` maps each adopter's own actions onto the same tests.
- **Black-box:** the suite only sees HTTP and the browser. The target exposes test-mode hooks: an enrolment code for a test passkey, a short ticket lifetime, an audit export, a **policy export** (so the suite can check POL-1 and the policy schema) and a **notification log** (so it can check the APR-9 credential notices).
- **Approver drivers and Playwright:** the tests themselves are plain HTTP (`fetch`, one signed-in session per test account). Only the human approval step uses a browser: the `webauthn-virtual` driver launches headless Chromium through Playwright, adds a virtual WebAuthn authenticator (a software passkey, through Chromium's DevTools protocol), enrols each test account's passkey by running the browser's own `navigator.credentials.create` on the target's origin, and approves a ticket by opening its `continue_url` and clicking the approval page's button, so the target sees a genuine signed assertion from a session other than the requester's. The `manual` driver replaces this with a person. The browser is downloaded separately (`npx playwright install --only-shell chromium`; in CI and in the Docker image), because install scripts are off.
- **Safety:** refuses a base URL marked as production unless explicitly overridden.
- **Test catalogue:** about 30 tests in v1.0, grouped as gate coverage, tickets, responses, policy, approver, limits and modes, audit (Level 2) and MCP (Level 3). Each test names the requirement IDs it covers.
- **Self-test:** `examples/broken-service` has one switch per fault (allow reuse, skip the payload check, accept any account's approval, build URLs from the request, run the action outside the consume step, accept duplicate JSON keys, ignore the method or query in the hash, accept a policy where `human` is looser than `unknown`, accept a profile the ticket doesn't allow, let a password session add an approver credential, drop the approval page's security headers, and so on). CI runs the suite against each switch and fails if any fault goes undetected.

## 9. Repository structure

```text
hitl-gate-kit/
  spec/                 HGK-Core, -Approver, -Policy, -Actor, -Audit, -Rollout
  schemas/              JSON Schemas + OpenAPI
  conformance/          suite source (TypeScript on Node 26), Dockerfile, mock IdP, sample hgk.config.yaml
  examples/
    broken-service/     deliberately faulty target (suite self-test)
    express-minimal/    smallest correct integration (v2.0)
  packages/             @hgk/* (v2.0)
  guide/                implementation guide
  docs/                 PRD, decisions, architecture, design, implementation plan
  .github/              CI (actions pinned to SHA), CODEOWNERS, templates
  package.json          npm workspace: conformance and examples/broken-service
  scripts/              repository checks (schema check)
  SECURITY.md  CONTRIBUTING.md  CHANGELOG.md  LICENSE (MIT: code, specification and guide text)
  .markdownlint-cli2.jsonc
```

## 10. Scalability, hosting and supply chain

- **No hosting.** The kit provisions no cloud resources; a cloud reference architecture does not apply. It runs in the adopter's system and CI.
- **Scaling the gate** is the adopter's concern, but the specification keeps it simple: tickets are short-lived rows with atomic conditional updates, so any database with compare-and-set works; no locks or extra infrastructure.
- **Suite cost:** one container, about 30 tests, minutes per run; fits a pull-request CI job.
- **Supply chain:** CI on every pull request runs format, lint, typecheck, unit tests, schema validation, the conformance self-test, secret scan, dependency review and static analysis. Third-party actions pinned to commit SHAs; changes to CI or build files need owner review. Releases: signed tags, npm provenance, CycloneDX SBOM, signed container image, SLSA build level 2 to start; always human-gated.

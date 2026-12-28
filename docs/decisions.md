# Decisions log (append-only)

Dated entries for key business and technical decisions. Earlier decisions that shaped the kit are in the prototype's [decisions.md](https://github.com/WilsonWordsofWisdom/systemsideHITL/blob/main/docs/decisions.md).

## 2026-11-27: Specification first; v0.1 is specification, conformance suite and guide

**Decision:** v0.1 ships the HGK specification, a black-box conformance suite and the implementation guide. The TypeScript reference SDK follows in v0.2.
**Why:** Adopters' stacks are mixed or unknown (Java, .NET, Python, Node). A TypeScript SDK alone would reach few of them; black-box tests let any implementation prove it holds.
**Alternatives:** SDK first (faster for Node adopters, excludes the rest); specification only (no way to prove conformance).

## 2026-11-27: The gate and approver are normative; agent detection is advisory

**Decision:** HGK-Core and HGK-Approver are normative. HGK-Actor is mostly informative; detection can only make a decision stricter. No detection weights are shipped as proven.
**Why:** Behaviour detection scored 0 against a modern browser agent in the prototype's Phase 6 testing, while the server-side gate held.
**Alternatives:** Ship tuned weights (unproven, and invites treating detection as the control).

## 2026-11-27: Approvers are pluggable, behind required properties

**Decision:** APR-1 to APR-5 define what any approver must prove. WebAuthn is the complete v0.1 profile; OIDC step-up and CIBA are draft until validated with real identity providers.
**Why:** Organisations already have identity providers and should be able to use them; the properties, not the mechanism, are what make approval trustworthy.

## 2026-11-27: Developed in public, MIT licence for code

**Decision:** This repository is public. Nothing is pushed that contains secrets, live test data, results files or unreviewed research notes. Releases stay a reviewed, human-gated step.
**Why:** Owner decision; supersedes the earlier plan to share privately first.
**Open:** the licence for specification and guide text (MIT or CC BY 4.0) must be chosen before the first content is pushed (implementation plan O1).

## 2026-11-27: The conformance suite must prove it catches faults

**Decision:** `examples/broken-service` has one switch per requirement fault; CI fails unless the suite catches every one.
**Why:** A suite that passes faulty implementations gives assessors false confidence. A mutation-style self-test makes a "pass" credible.

## 2026-11-27: No hosted service; no cloud resources

**Decision:** The kit runs in the adopter's environment and CI. Nothing is provisioned.
**Why:** Hosting is a non-goal; the gate belongs inside each organisation's own system.

## 2026-11-27: Security review of the architecture; high-severity fixes adopted

**Decision:** Seven high-severity findings (SA-1 to SA-7) from a review of `architecture.md` are fixed in the specified design:

- **SA-1:** the gap between checking a ticket and running the action → new CORE-17 (check, consume and execute as one atomic unit).
- **SA-2:** the policy could let `human` be looser than `unknown` → new POL-1 start-up check.
- **SA-3:** the payload hash didn't cover enough → CORE-5 now covers the method, route, query and the parsed body, and refuses duplicate JSON keys.
- **SA-4:** enrolment and recovery could bypass the gate → APR-5 extended; new APR-9 (credential and recovery changes are `critical`, the account holder is notified, a cooling-off period).
- **SA-5:** approval method downgrade → new APR-11 (allowed profiles fixed in the ticket); the OIDC profile requires a phishing-resistant `acr`/`amr` and a fresh `auth_time`.
- **SA-6:** a relayed link or QR code can phish → APR-4 shows the origin; APR-6 requires an origin-bound credential on the approving device, or the cross-device BCP mitigations.
- **SA-7:** no approval page hardening → new APR-10.

POL-1, APR-9, APR-10 and APR-11 join Level 1.
**Why:** Each was a way around the gate that didn't need to break its cryptography. Sources: OWASP Transaction Authorization Cheat Sheet (sections 1.2-1.4, 2.2, 2.6, 2.8), PSD2 RTS Article 5 (dynamic linking), RFC 7493 and RFC 8785, RFC 8176, IETF draft-ietf-oauth-cross-device-security.
**Impact:** the prototype will likely need changes in K4 to pass Level 1/2 (atomic execute with consume, reserved credential actions in its policy, new-credential notification, approval page headers). Its current policy already meets POL-1.
**Deferred:** medium- and low-severity findings (observe-mode controls, the external policy engine floor, audit integrity, agent-message templates, sender-constrained tokens, approval flooding, guessing at the approval step, test-mode hooks, the 202 status, image hardening, a threat-model section) await an owner decision.

## 2026-11-27: Medium-severity security gaps noted (not yet adopted)

**Status:** open. These came from the same architecture review as SA-1 to SA-7. They are recorded so they aren't lost; each needs an owner decision before it changes the architecture.

| ID | Gap | Proposed fix | Affects |
|---|---|---|---|
| SA-8 | **Same-browser computer-use agents:** an agent driving the person's browser can operate the approval page and the passkey prompt, and type a PIN it has seen (prototype gaps H2, H3) | At Level 2, approving on a different device becomes a **must** whenever there is agent evidence; prefer biometric user verification; state the remaining risk in the guide | APR-6, Level 2 |
| SA-9 | **Observe mode turns enforcement off:** the switch itself is a bypass if it can be reached | Only set through configuration or deployment by an admin, never by a request; never applies to `critical` actions or credential management; turning it on is audited and alerted | CORE-16 |
| SA-10 | **An external policy engine (AuthZEN) can loosen decisions** | The final decision is the stricter of the local policy and the engine's answer; engine errors or timeouts fail closed; calls to it are authenticated | §2, HGK-Policy |
| SA-11 | **Audit records:** an unsalted hash of an IPv4 address can be reversed (only 2³² values); records aren't tamper-evident; a failed audit write isn't handled; `evidence` may hold personal data | Keyed HMAC with key rotation; a hash chain or append-only store; a failed audit write blocks the gated action at Level 2; data-protection and retention notes; minimise `evidence` | HGK-Audit, data model |
| SA-12 | **The agent-facing message can carry prompt injection:** user-controlled text (a resource name, for example) placed in `message_for_user` reaches the agent | Messages built from fixed templates with no user-controlled text; the approval summary is never returned to the agent | CORE-14 |
| SA-13 | **A stolen API or MCP bearer token can redeem a ticket** as the "same client plus user" | Level 3 recommends sender-constrained tokens (DPoP, RFC 9449, or mutual TLS); check token audience; never accept tokens not issued to this server (MCP "token passthrough" rule) | CORE-10, Level 3 |
| SA-14 | **Approval fatigue and flooding** (OWASP agentic threat T10, "Overwhelming Human in the Loop") | A new ticket for the same action and resource replaces older pending ones; the pending-approval cap becomes a **must** at Level 2; declines raise alerts (CISA push-bombing guidance); rate limits group IPv6 addresses by /64 | APR-7, CORE-15 |
| SA-15 | **Guessing at the approval step:** repeated failed approvals aren't bounded per ticket | After N failed approval attempts the ticket is rejected and the process restarts (OWASP Transaction Authorization 2.4) | APR-3, CORE-15 |

**Why it's recorded now:** none of these breaks the gate's core binding, but each weakens a control around it. Low-severity findings stay as listed under "Deferred" in the previous entry.

## 2026-11-28: Traceability through the requirement index, not per-journey Gherkin files

**Decision:** The kit has no `docs/tests/*.feature` files. `spec/index.md` (K2) is the single traceability record: requirement ID → source → conformance tests → `broken-service` fault switch. Each PRD journey (KJ1–KJ6) names how it is checked instead.
**Why:** The kit serves many systems, each with its own business journeys, so Gherkin written against one set of journeys wouldn't carry over. The gate's behaviour is the same everywhere, and the conformance suite already tests it in a way that works across systems (through `hgk.config.yaml`). Most kit journeys (KJ1, KJ4–KJ6) are people following the guide, which the K5 read-through checks; Gherkin for them would describe steps no test runs.
**Exception noted:** this departs from the owner's testing SOP, which asks for one Gherkin file per PRD journey. It is a deliberate, project-specific exception (owner decision).
**Alternatives:** Gherkin per kit journey (mostly not executable); the conformance catalogue written as Gherkin with a BDD runner (readable for assessors, but adds a dependency and a second copy of every test; may be revisited after v0.1).

## 2026-11-28: MIT for everything; right to publish confirmed; baseline docs signed off

**Decision:** The specification and guide text use the same MIT licence as the code; there is no separate `LICENSE-spec` (O1). The owner confirms the right to publish this work (O2) and signs off the PRD, architecture and design as the baseline to build from (O3).
**Why:** Owner decision. One licence is simpler for adopters and contributors, and MIT's grant already covers "associated documentation files".
**Alternatives:** CC BY 4.0 for the text (the usual licence for prose, with attribution, but a second licence to track).

## 2026-11-28: K1 CI scope: checks for what exists now

**Decision:** The K1 CI runs Markdown lint, a gitleaks secret scan, dependency review on pull requests, and CodeQL on the GitHub Actions workflows. Every action is pinned to a full commit SHA, and Dependabot proposes updates as pull requests. Schema validation joins in K2 and TypeScript format, lint and typecheck in K3. Markdown lint uses the default rules except line length (MD013) and table pipe spacing (MD060), which are cosmetic.
**Why:** CI that checks nothing real gives false assurance. Each check is added when there is something for it to check. CodeQL's `actions` language finds workflow injection and permission problems now, before any code exists.
**Alternatives:** Semgrep (needs a separate rule set); adding Prettier now (would reformat every table in the docs for no gain).

## 2026-11-28: Unusual characters on the approval page block approval

**Decision:** When a user-controlled value in the approval summary holds bidirectional-control characters or confusable characters (letters from another script that look like Latin ones, or mixed scripts in one value), the approval page blocks approval. It shows why, marks the value, shows hidden characters visibly and gives the next step; declining stays available. K2 makes this normative in APR-10, which the architecture currently words as "neutralised or flagged".
**Why:** Owner decision (option B). The approval page is what the person trusts; if a value can be disguised, an approval of it means nothing. Blocking is the safest choice.
**Trade-off accepted:** legitimate names in non-Latin scripts (Arabic, Hebrew, Greek, Cyrillic and others) will sometimes be blocked. The guide will cover how adopters tune what counts as confusable for their users.
**Alternatives:** warn but allow approval (never blocks a real person, but the warning can be skimmed past); block only bidirectional-control characters and warn on confusables (fewer false blocks, more to specify).

## 2026-11-28: Medium security findings SA-8 to SA-15 adopted

**Decision:** All eight medium findings from the 2026-11-27 review are adopted (owner decision) and folded into the specification as it is written in K2:

| Finding | Where it lands |
|---|---|
| SA-8, same-browser agents | APR-6 becomes a must at Level 2 whenever there is agent evidence; biometric user verification preferred |
| SA-9, observe mode as a bypass | CORE-16: set only by configuration or deployment, never covers critical actions or credential management, audited and alerted |
| SA-10, external policy engine | New POL-2: the stricter of local policy and engine wins; engine calls authenticated; errors fail closed |
| SA-11, audit records | HGK-Audit: keyed HMAC for network addresses, tamper-evident records, a failed audit write blocks the action at Level 2 |
| SA-12, prompt injection through messages | CORE-14: fixed templates, no user-controlled text, the approval summary never returned to the agent |
| SA-13, stolen or passed-through tokens | CORE-10: token audience checked, no passthrough; sender-constrained tokens recommended, expected at Level 3 |
| SA-14, approval flooding | New CORE-18 (a new ticket supersedes a pending one); APR-7 cap a must at Level 2; declines alert; CORE-15 groups IPv6 by /64 |
| SA-15, guessing at the approval step | New CORE-19: a ticket is rejected after at most 5 failed approval attempts |

**Choices made while writing HGK-Core** (open to owner review):

- New behaviours get new IDs (CORE-18, CORE-19, POL-2) rather than extending existing ones, so each has its own test and fault switch. CORE-18 and CORE-19 are Level 2, with the other abuse limits.
- The failed-attempt limit is "at most 5", a ceiling the deployment may lower.
- In observe mode, `gate` decisions are recorded but not enforced, while `deny` decisions stay enforced: observe mode exists to tune approvals, not to open actions the policy never allows.
- Status codes for `ticket_invalid` (`409`, or `404` for `not_found`) are proposed and confirmed with the schemas in K2.
- Each requirement has its own heading so the index and the report can link to it (design.md section 4 updated).

**Why:** Owner decision to fix these while the normative text is first written, which is cheaper than revising it after v0.1.
**Impact:** the prototype will likely need more changes in K4 (ticket supersession, the attempt limit, message templates, audit HMAC and chaining).

## 2026-11-29: HGK-Approver and HGK-Policy written; prototype gaps logged for K4

**Decision:** `spec/HGK-Approver.md` (APR-1 to APR-11, WebAuthn profile Stable, OIDC step-up and CIBA Draft) and `spec/HGK-Policy.md` (policy format, POL-1, POL-2, AuthZEN mapping) are written. Choices made while writing them (open to owner review):

- **POL-1 covers every actor class:** `suspected_agent` may not be looser than `unknown` either, not only `human` and `declared_agent`.
- **Reserved action names:** `approver_credential_add`, `approver_credential_remove` and `recovery_change` must appear in every policy as `critical`, so POL-1 and APR-9 can be checked from the policy alone.
- **WebAuthn challenge encoding** follows the prototype: `SHA-256(UTF-8(ticket_id "|" payload_hash "|" nonce))`, replacing the `‖` notation.
- **APR-7:** the pending cap is at most 5 (3 recommended), and a request over it gets `rate_limited`. The confirmation code travels in a new optional `confirmation_code` field of the gated response (HGK-Core section 5.1). A decline raising an alert is a SHOULD, because it can't be tested from outside.
- **APR-9:** the cooling-off period is a SHOULD (24 hours recommended); once a policy sets one, it is enforced.
- **AuthZEN:** its yes/no `decision` maps to `deny` or `allow`, with `"hgk_decision": "gate"` in the response context meaning `gate`.
- **Status labels:** the WebAuthn profile is "Stable" (the design document's vocabulary), not "Complete".

**Prototype comparison (K2 step 2):** the prototype's passkey approval matches the WebAuthn profile: the ticket-bound challenge with a 128-bit single-use nonce, a 5-minute challenge bound to the approver's session, user verification, origin and RP ID checks, and the credential owner check. Its enrolment matches APR-5: 60-bit single-use enrolment codes stored as hashes, 15-minute lifetime, 5 wrong entries lock entry, a fresh sign-in, and no enrolment from an approval-only session. Gaps to close in K4:

| Gap | Requirement |
|---|---|
| Adding or removing a passkey isn't a gated critical action; no change notices; no cooling-off period | APR-9 |
| The policy lacks the reserved actions, so it now fails POL-1 (the 2026-11-27 note that it meets POL-1 predates the reserved actions) | POL-1 |
| Tickets don't record allowed profiles or the policy version; profile names `passkey` and `device` map to `webauthn` | APR-11 |
| No confirmation code, no pending cap (the phone page lists up to 20), no cool-down after a decline | APR-7 |
| The other-device route exists but isn't required when there is agent evidence | APR-6 (Level 2) |
| Failed approvals are limited per user and per address, not per ticket | CORE-19 |
| Supersession is per web session, not per user, and doesn't apply to OAuth clients; an identical pending ticket is reused rather than replaced | CORE-18 |
| Framing is blocked and approve and decline have CSRF protection, but `Referrer-Policy` is `strict-origin-when-cross-origin` (needs `no-referrer`), no `Cache-Control: no-store` was seen, and unusual-character blocking is not yet checked | APR-10 |
| Policy fields differ: `gate.methods`, `human_fresh_auth_skip_seconds`; new `gate` settings missing | HGK-Policy section 1.1 |

## 2026-11-29: How the prototype gaps are resolved

**Decision (owner):** for each gap logged in the previous entry:

| Gap | Resolution | Where |
|---|---|---|
| APR-9 | Adding or removing a passkey becomes a gated critical action approved with an existing passkey; change notices in-app and by email, recorded in the test-mode notification log; a "usable from" time on each passkey (24 hours in production, shortened in test mode) | Prototype, K4 |
| POL-1 | The prototype's policy lists the three reserved actions as critical, once their routes are gated (APR-9) | Prototype, K4 |
| APR-11 | Tickets record the allowed profiles and the policy version at creation, checked on approval; `passkey` and `device` renamed to `webauthn` | Prototype, K4 |
| APR-7 | All three: a pending cap of 3 per user (`rate_limited` over it), a 2-minute cool-down after a decline, and a confirmation code on both screens | Prototype, K4 |
| APR-6 | `session` mode: with agent evidence, approval in the requesting session is refused. The kit also defines an optional stricter `device` mode (only a cross-device authenticator: WebAuthn hybrid or a security key) with its own conformance test | Spec now; prototype `session` mode in K4 |
| CORE-19 | A per-ticket failed-attempt count. The limit is set in the policy, default 5; deployments may change it to suit their system, values above 5 are not recommended and the report warns about them | Spec now; prototype in K4 |
| CORE-18 | The spec follows the prototype: supersession per requester (session, or OAuth client plus user), and an identical pending request may reuse its ticket. The prototype adds the OAuth-client case | Spec now; prototype in K4 |
| APR-10 | `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on the approval page and its API routes; confirm `__Host-` and `SameSite=Strict` cookies; an in-house unusual-character check (bidirectional controls and mixed scripts, using Unicode script properties, no new dependency). The spec keeps "a CSP" without requiring `script-src` | Prototype, K4 |

**Why:** each option was chosen after weighing its trade-offs (2026-11-29): the stronger fix where it is affordable, and the prototype's proven behaviour where it was the better design (CORE-18).
**Trade-offs accepted:** `session` mode leaves the risk of an agent opening a second session in the same browser (stated in the guide); `device` mode excludes people without a second device unless the service offers a fallback; the in-house character check misses whole-script confusables (a word written entirely in look-alike letters); a configurable attempt limit lets deployments weaken CORE-19, made visible by the report warning.

## 2026-11-29: HGK-Actor, HGK-Audit and HGK-Rollout written; requirement index complete

**Decision:** `spec/HGK-Actor.md` (ACT-1 to ACT-3), `spec/HGK-Audit.md` (AUD-1 to AUD-6) and `spec/HGK-Rollout.md` (informative) are written, and `spec/index.md` now traces all 41 requirement IDs (K2 steps 3 and 5). Choices made while writing them (open to owner review):

- **Actor levels:** ACT-1 (unknown by default; requesters can't lower their class) is Level 1, because CORE-2 depends on it. ACT-2 (evidence precedence) and ACT-3 (escalate-only) are Level 2, with APR-6, which uses "agent evidence". A service that classes everyone as `unknown` still meets Level 1.
- **Audit IDs:** AUD-1 events, AUD-2 no secrets, AUD-3 keyed HMAC for addresses (key rotated, RECOMMENDED at most every 90 days, key ID on each record), AUD-4 tamper-evident (a hash chain, or an append-only store the service can't change), AUD-5 a failed write blocks the gated action, AUD-6 minimised evidence and a documented retention period. All Level 2.
- **Checked by the assessor, not a test:** an append-only store (AUD-4) and the retention period (AUD-6) can't be observed from outside; the index says so.
- **Rollout has no IDs:** it is informative; its one normative rule is CORE-16.

**Prototype comparison:** the classifier matches ACT-1 to ACT-3 (protocol identity, then self-declaration, then behaviour score; escalate-only within a session; `unknown` by default). Addresses are already stored as a keyed HMAC. Gaps to close in K4:

| Gap | Requirement |
|---|---|
| Observe mode lets `deny` decisions through as well as `gate`; the spec keeps `deny` enforced | CORE-16 |
| The address HMAC key is the session secret, with no rotation and no key ID on records | AUD-3 |
| Audit records are neither chained nor in an append-only store | AUD-4 |
| For allowed actions the record is written after the action runs; whether a failed write blocks gated actions is not yet checked | AUD-5 |
| No documented retention period for audit records | AUD-6 |

## 2026-11-29: Schemas, OpenAPI and the schema check in CI (K2 step 4)

**Decision:** `schemas/` holds JSON Schemas (2020-12) for the gated response, `denied`, `rate_limited`, `ticket_invalid`, the ticket status endpoint, the policy and the audit record, plus an OpenAPI 3.1 description. A new CI job, "Schema check", runs `scripts/check-schemas.sh` on every pull request: every schema is valid, every valid example passes, every invalid example fails, and `openapi.yaml` is valid against the official OpenAPI 3.1 schema (vendored, with its hash checked).

**Choices (open to owner review):**

- **Tool:** `check-jsonschema` 0.39.0 (PyPI; maintained in the `python-jsonschema` GitHub organisation, published since 2021, about 4.4 million downloads a month). 0.40.0 was a day old, so the previous release is pinned. CI installs it and its 15 dependencies with `--require-hashes` from `.github/requirements/schema-check.txt`, every hash taken from PyPI and the resolved files checked against them. Dependabot proposes updates. Alternatives: `ajv-cli` (Node; older, and the Node toolchain arrives in K3) and Redocly CLI for OpenAPI (a second tool); either can replace this in K3 if a single toolchain is preferred.
- **Status codes confirmed:** `ticket_invalid` is 409, or 404 for `not_found`; `rate_limited` is 429 with `Retry-After` and a `retry_after` field.
- **POL-1 in the schema:** the policy schema encodes "no class looser than `unknown`" and the reserved actions (present, critical, never `allow`), so the suite can check an exported policy with the schema alone.
- **Ticket status is strict:** its schema allows no extra fields, so an approval summary in the status response fails validation (CORE-14).
- **`resume.poll`** may be a path on the service's origin as well as an absolute URL, as the prototype returns.
- **No `$id` yet:** schemas refer to each other by relative file name; stable `$id` URLs are added at release (K6).

**Prototype gaps found (for K4):**

| Gap | Requirement |
|---|---|
| The ticket status endpoint returns the approval `preview` to the requester | CORE-14 |
| `rate_limited` has no `retry_after` field | HGK-Core 5.2 |
| The retry header is `X-HITL-Ticket`; the spec's name is `HITL-Ticket` (to be settled in K2 step 7) | HGK-Core 5.3 |

## 2026-11-29: The retry header is `HITL-Ticket` (K2 step 7)

**Decision (owner, option A):** the retry header is `HITL-Ticket`. The gated response's `resume.retry_with_header` must name `HITL-Ticket`. Gates must accept `HITL-Ticket` and should also accept `X-HITL-Ticket` for compatibility with earlier clients. A request carrying both with different values is refused, and neither ticket is redeemed.
**Why:** RFC 6648 advises against the `X-` prefix for new headers, and this header is meant to be shared across services. Accepting the old name keeps existing clients, such as agents built against the prototype, working.
**Alternatives:** `X-HITL-Ticket` as the name (matches the prototype today, but against current IETF guidance).
**Impact (K4):** the prototype changes `resume.retry_with_header` to `HITL-Ticket`, keeps accepting `X-HITL-Ticket`, and refuses conflicting headers. This replaces the K2 step 7 row in the 2026-11-29 schema entry's gap table.

## 2026-11-29: The prototype's canonical JSON against RFC 8785 (K2 step 6)

**Result:** the prototype's `canonicalJson` was run against the RFC 8785 reference test vectors (Anders Rundgren's `cyberphone/json-canonicalization`, Apache-2.0) and the number samples in RFC 8785 Appendix B ([systemsideHITL pull request #18](https://github.com/WilsonWordsofWisdom/systemsideHITL/pull/18)). 30 of 34 checks match: all six reference vectors (key order by UTF-16 code units, string escaping, number serialisation) and all 24 serialisable number samples. Four differ:

| Difference | Risk | Decision (owner) |
|---|---|---|
| `NaN` and `Infinity` serialise as `null` instead of being refused | **For the kit: real.** `JSON.parse("1e999")` is `Infinity`, so an implementation that hashes the canonical form but hands the parsed value to its service would let `"amount": 1e999` pass as an approval of `"amount": null` (CORE-5). **In the prototype: no bypass**, because its body reader turns every non-string JSON value into a string first, so `1e999` reaches both the hash and the service as `"null"` and the action that runs is the one approved (corrected 2026-11-29) | **Fix:** refuse non-finite numbers in `canonicalJson`; the gate refuses the request, as CORE-5 already requires for input that can't be canonicalised |
| Lone surrogates, in strings and member names, are escaped instead of refused | Low: no collision, but the hash differs from other RFC 8785 implementations | **Fix:** refuse them, matching RFC 8785 and I-JSON |

**How:** the fix goes in its own prototype pull request with tests; the four tests marked `it.fails` in pull request #18 then fail until their markers are removed, so the fix can't land unnoticed.
**Also noted for K4:** duplicate JSON member names are a parser-level gap, outside `canonicalJson`: `JSON.parse` keeps the last value, where CORE-5 requires refusing the request.
**Also noted for K4 (owner decision):** the prototype's body reader (`readBody`) turns non-finite JSON numbers into the string `"null"` instead of refusing the request. It isn't a binding bypass, since the service receives the same value that was hashed, but CORE-5 expects such input to be refused.

## 2026-11-30: Conformance suite foundations (K3-a)

**Decision:** the conformance suite starts in `conformance/` as a Node and TypeScript package with: the `hgk.config.yaml` format (schema `schemas/hgk-config.schema.json`), a loader that reports every problem with its field, the production guard, a `check-config` command, and 18 unit tests. CI gains a "Conformance suite" job (format, lint, typecheck, unit tests, sample config) and CodeQL now scans TypeScript as well as the workflows. Choices (open to owner review):

- **Node 26** (the current LTS, "Lithium"), running TypeScript directly with type stripping: no build step, which keeps the Docker image simple later.
- **TypeScript 6.0.3, not 7.x:** typescript-eslint 8.73 supports TypeScript below 6.1 only. Revisit when it supports 7.
- **Dependencies**, each checked on npm (age, weekly downloads, maintainers, source repository) and pinned to a release at least a week old: runtime `yaml` 2.9.1, `ajv` 8.20.0, `ajv-formats` 3.0.1; development `typescript` 6.0.3, `@types/node` 26.6.6, `eslint` 10.15.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.73.0, `prettier` 3.10.1, `vitest` 5.1.1. `npm audit`: 0 vulnerabilities. Command-line parsing uses Node's built-in `parseArgs` instead of another package.
- **Supply chain:** `conformance/.npmrc` turns off install scripts and saves exact versions; CI installs with `npm ci` from the committed lockfile; Dependabot proposes npm updates; `actions/setup-node` is pinned to the v7.1.0 commit.
- **No credentials in the config:** accounts name environment variables (`*_env`), and the schema refuses any other field, so a config can be shared or committed safely. The suite reports which variables are unset, never their values.
- **Production guard:** a target marked `environment: production` is refused unless `--allow-production` is passed on the command line. The override is deliberately not a config setting, so a copied config can't authorise itself.
- **https only, except localhost:** passkeys need a secure origin.
- **Markdown lint** now ignores `node_modules` at any depth.

**Developer documentation, in three layers (owner decision, same day):** now, an "Adopting the suite" section in `conformance/README.md` (what a service needs, mapping its actions, a config reference); in K3-b, the test-mode hooks contract in `schemas/openapi.yaml`, with `broken-service` as its reference implementation; in K5, the full implementation guide. Until K3-b, the README tells adopters not to build the hooks yet.

**Credential check (same day):** CodeQL flagged `check-config` for logging "sensitive data" (`js/clear-text-logging`) because it prints unset environment variable names read from `password_env`. A test (`conformance/test/no-secrets.test.ts`) now runs the real command with known secret values in nine scenarios and searches all its output. It confirmed the alert is a false positive: only variable names are printed, never values. It also found a real leak CodeQL missed: a user name and password in `target.base_url` (`https://user:password@host`) were accepted and printed. They are now refused by the schema and by the loader, with a test.

## 2026-11-30: broken-service, part 1, and the test-mode hooks contract (K3-b1)

**Decision (owner, 2026-11-30):** `examples/broken-service` is built in three pull requests (K3-b1 core; K3-b2 approver; K3-b3 actor, observe mode, policy engine); WebAuthn verification will use `@simplewebauthn/server`; the two TypeScript packages share an npm workspace at the repository root; and every test-mode hook needs an `HGK-Test-Key` header in addition to test mode.

**K3-b1 delivers:** sign-in, the gate (CORE-1 to CORE-15, CORE-17, CORE-18), the policy and POL-1, audit (AUD-1 to AUD-5), and the test-mode hooks, with 25 of the 53 fault switches. 29 tests check the service with every switch off; 25 more turn on each built switch alone and show it breaks its requirement; a coverage test fails if a built switch has no test.

**The hooks contract** is in `schemas/openapi.yaml` (tag "Test-mode hooks"): enrolment code, policy export, audit export, notification log, and failure injection (decision errors, audit write failures, the policy-engine stub). Hooks exist only in test mode; the service refuses to start in test mode when marked as production; a missing or wrong key gives the same `404` as test mode being off; hooks never change tickets or sign anyone in. The config gains `hooks.test_key_env` (required) and `hooks.inject` (optional).

**Choices made while building it (open to owner review):**

- **Workspace:** the root `package.json` holds the shared development tools; `.npmrc`, `.nvmrc`, ESLint and Prettier configuration moved to the root; one lockfile. The "Conformance suite" CI job now runs from the root and covers both packages (its name is kept, so required-check settings don't change).
- **A switch that isn't built yet stops start-up**, rather than silently doing nothing.
- **In-memory and single-process:** redemption checks, consumes and runs in one synchronous step, which is what makes it atomic. The `execute_outside_consume` fault pauses 25 ms between the checks and the action, as a database round trip would, so concurrent retries can all get through.
- **Paying records each payment** instead of refusing a second one, so a double payment is visible; single use is the ticket's job (CORE-9).
- **An unlisted action (`archive_invoice`) has a real effect**, so `allow_unlisted` is observable.
- **Actor class:** `unknown` by default; an `X-Agent` header declares an agent; any claimed class is ignored unless `trust_client_class` is on (ACT-1). Precedence and escalation arrive in K3-b3.
- **Deferred to K3-b3:** bearer tokens and the `accept_foreign_token` switch (CORE-10's token part), which need a token endpoint.
- **Schema fixes found by Ajv's strict mode:** seven subschemas that used `properties` without `"type": "object"` (policy and ticket-status schemas) now declare it.
- **`continue_url` may be `http` on localhost** in a test environment (schema and HGK-Core 5.1), as the config already allowed; elsewhere it must be `https`.

## 2026-11-30: broken-service, part 2: the approver (K3-b2)

**Delivered:** the reference approval page, passkey approval and enrolment with `@simplewebauthn/server` 14.1.0 (MIT; checked on npm; already used by the prototype), and gated credential management: APR-1 to APR-11, CORE-8, CORE-19, AUD-1. 19 more fault switches are built (44 of 53). 20 new tests check the approver end to end with a software authenticator (real registrations and signed assertions), and 19 more each turn on one new switch; 97 tests in all.

**Choices (open to owner review):**

- **Cooling-off applies to credentials added after the first** (through `approver_credential_add`). The first, enrolled with out-of-band proof (APR-5), can approve at once; otherwise a new account couldn't approve anything for a day. HGK-Approver APR-9 item 4 now says so.
- **Adding a passkey:** the registration is verified before the gate decides, and its challenge is used up only when the passkey is stored, so the retry with the approved ticket can verify the same registration again while consuming the ticket and storing the passkey stay one step.
- **Disguised characters** (APR-10, owner decision 2026-11-28): bidirectional-control characters, or Latin mixed with Cyrillic or Greek in one value. Whole words written entirely in look-alike letters aren't detected, as decided for the prototype (no confusables dependency).
- **Agent evidence** is a ticket created by a `declared_agent` or `suspected_agent`; in `session` mode its requesting session can't approve, and in `device` mode only a `cross-platform` assertion can.
- **APR-11 is testable:** a `write_off_invoice` action allows only the `oidc` profile, which broken-service doesn't offer, so a passkey approval must be refused.
- **No approval-only session:** the account holder approves from any signed-in session, so APR-10's `__Host-` cookie rule doesn't arise here.
- **The page's script hasn't run in a browser yet:** tests call the approval endpoints the way the script does. The `webauthn-virtual` driver (K3-c) will drive the real page in Playwright.

## 2026-11-30: TypeScript stays at 6.0.3 until typescript-eslint supports 7

**What happened:** Dependabot's update to TypeScript 7.0.2 (pull request #18) was merged. typescript-eslint 8.74 supports TypeScript below 6.1 only, so `npm ci` failed to resolve the dependencies and CI failed on `main` from then on.
**Decision:** TypeScript goes back to 6.0.3. Dependabot's npm updates now ignore TypeScript 6.1 and later, with a comment saying when to remove the rule. The other Dependabot updates merged with it (vitest 5.1.2, @types/node 26.6.11) stay.
**Why:** a dependency update that breaks the install is caught by CI, but nothing stopped the merge because `main` has no required checks yet (K1.6). Branch protection with the "Conformance suite" check required would have blocked it.

## 2026-11-30: broken-service, part 3: actor evidence, observe mode, policy engine, tokens (K3-b3)

**Delivered:** ACT-2 and ACT-3 (evidence precedence, escalate-only), CORE-16 (observe mode), POL-2 (a policy-engine stub), CORE-10's token part (a minimal token endpoint with audiences), and AUD-6 (minimised evidence). The last 9 fault switches are built: **all 53 now exist, each with a test** (116 tests). With nothing left unbuilt, the "not built yet" start-up check is removed; an unknown switch still stops start-up.

**Choices (open to owner review):**

- **Evidence, strongest first:** a bearer token from a client registered as an agent (standing in for an `act` claim or a signed agent identity); an `X-Agent` header; a behaviour score from an `X-Signals` header (`webdriver` 50, `untrusted_events` 30, `no_pointer` 20, regular keystroke timing 15; a suspected agent at 50); then earlier agent evidence in the same session or OAuth client plus user. Weights are broken-service's own and not presented as proven.
- **Evidence in audit records** holds the deciding rule, the signals that fired and the score; never raw signals such as keystroke timings (AUD-6).
- **Observe mode** comes only from deployment settings (`HGK_OBSERVE=1` and `HGK_OBSERVE_UNTIL`, at most 24 hours ahead), ends by itself, never covers critical actions (which include credential management), keeps `deny` enforced, and is audited with an alert when turned on. Signed-in users see it through `GET /api/notices`.
- **The policy engine** is a stub driven by the inject hook: its answer can only make a decision stricter, and `error` or `timeout` fails closed (gate, or deny for a critical action).
- **Tokens:** `POST /oauth/token` issues an opaque bearer token with an audience; a token for another audience is refused; the requester is the OAuth client plus user. Tokens can't approve or enrol passkeys, which need a browser session.
- **Audit retention (AUD-6):** broken-service keeps records in memory only; its README says so, as the requirement asks a deployment to document retention.

## 2026-11-30: The test runner and approver drivers (K3-c)

**Delivered:** the conformance runner (`node src/cli.ts run`), the `webauthn-virtual` and `manual` approver drivers, the first three catalogue tests (CORE-1, CORE-9, CORE-12), and level reporting. An integration test runs the suite with a real browser against `broken-service`: every test passes with no faults on, `allow_reuse` and `wrong_response_shape` are each caught by their test, and a second run against the same service passes.

**Choices (open to owner review):**

- **Playwright 1.65.1** (`playwright` library, not its test runner; Apache-2.0; Microsoft; checked on npm). CI downloads its pinned Chromium build with `npx playwright install --with-deps --only-shell chromium`; the integration tests fail rather than skip in CI when no browser is present. Locally, `HGK_BROWSER_CHANNEL=chrome` uses an installed Chrome (the browser download failed TLS verification in the build environment, which was not bypassed).
- **The driver enrols through the service's own registration endpoints** from inside the page, so the browser's real WebAuthn runs; their request and response contract is added to `schemas/openapi.yaml` (tag Approval). The approval page's buttons are found by configurable CSS selectors. New optional config fields: `approver.register_options`, `register_verify`, `approve_button`, `decline_button`, `manual_timeout_seconds`.
- **Reset hook (owner decision):** a second run failed because each run's virtual authenticator needs a fresh first passkey and the accounts still held the last run's (APR-5 rightly blocks re-enrolling). `POST /hgk-test/reset` returns a test account and its test data to their starting state (passkeys, tickets, cool-downs, rate counters, notices, and the data the gated actions use); audit records are kept (AUD-4). The hooks rule now reads "read state, inject failures, or reset a test account". The config field `hooks.reset` is optional but recommended.
- **Levels:** a requirement passes if any of its tests passes and none fails; a level is met only if all its requirements pass. Untested requirements block a level, so no level can be met until the catalogue is complete (K3-d).
- **Exit codes:** 0 met (or, without `--require-level`, no test failed), 1 not met or a test failed, 2 usage, 3 could not start.

## 2026-11-30: RFC 8693 token exchange: identity evidence, never approval

**Decision (owner, option A):** the kit adopts OAuth 2.0 Token Exchange (RFC 8693) as **evidence of who is acting**, not as authorisation of gated actions, and fixes the rules in the specification now, before the test catalogue is built:

- **New ACT-4 (Level 2, when the service accepts delegated tokens):** an `act` claim counts only in a validated token (signature, trusted issuer, audience, expiry) and makes the request `declared_agent` (protocol identity); `act` in any other token is ignored; a nested `act` is a delegation chain, every link agent evidence; `may_act` never lowers a class and never counts as approval.
- **CORE-10 extended:** for a delegated token the requester also includes the outermost actor, so one agent can't redeem a ticket another agent obtained for the same person.
- **New APR-12 (Level 1):** delegated authority never approves. No access token can approve a ticket, however scoped; approval endpoints refuse bearer-token-only requests; identity-provider approver profiles need a fresh authentication of the person for the ticket.

**Why:** a delegated token is strong evidence that an agent is acting, because the authorisation server, not the agent, writes `act`. But it carries the agent's authority, and HGK's control is the person's own approval of the exact action: a token can get an action gated, never approved. Before this, the specification mentioned `act` only as an example (ACT-2) and the "no delegated approval" rule was implied rather than stated.
**Alternatives:** treat a narrowly scoped delegated token as sufficient for some actions (rejected: it would let an agent approve its own request); leave it for v0.3 (rejected by the owner: the rules should be fixed before the catalogue).
**Impact:** the index gains ACT-4 and APR-12 (43 requirements) and four planned fault switches (`ignore_act_claim`, `trust_unvalidated_act`, `ignore_actor_in_requester`, `token_can_approve`). `broken-service` gets a token-exchange endpoint and those switches, and the suite their tests, in K3-d. The MCP profile (v0.3) builds on ACT-4. The prototype's MCP tokens are checked against ACT-4 in K4.

## 2026-11-30: RFC 9396 authorization details: describing the action, never approving it

**Decision (owner, option A, with the RFC 8693 change):** OAuth 2.0 Rich Authorization Requests (RFC 9396) are incorporated in two places, neither adding a Level requirement:

- **Identity-provider approver profiles** (HGK-Approver section 7; Draft with OIDC step-up in v0.2 and CIBA in v0.3): HGK defines one `authorization_details` type, `urn:hgk:gated-action:v1` (ticket, payload hash, action, resource, origin, summary, confirmation code), with a JSON Schema. A profile sends exactly one object for one ticket, built from the ticket record; pushes (PAR) or signs (JAR) it; refuses the approval unless the returned details match exactly; requests no refresh token and never reuses the grant; and never sends a summary that APR-10 would block.
- **Agent tokens** (HGK-Policy section 4, informative): `authorization_details` on an agent's token can only make a decision stricter (an action outside them should be denied); they describe what an agent may ask for, never what the person approved (APR-12).

**Why:** RAR solves "show the person exactly what they are approving" at an identity provider, the same problem the approval page solves for WebAuthn (APR-4), and gives every identity provider one description of a gated action. But RFC 9396 stores consent as a reusable grant and leaves replay and per-transaction binding to the implementer (sections 6, 11.2, 12), so the profile rules turn it into a one-time, ticket-bound approval.
**Not adopted:** RAR as a core or Level 1 requirement (the WebAuthn profile doesn't need it, and identity-provider support is still thin); a scoped delegated token as approval (APR-12).
**Sources:** RFC 9396 (read in full); a vendor article on scoping agent permissions with RAR (MojoAuth, 2026-08-06), whose "token exchange says who, RAR says what" pairing goes beyond the RFC, which doesn't mention RFC 8693.

## 2026-11-30: Test catalogue, part 1: the gate, tickets, responses, policy (K3-d1)

**Delivered:** 34 conformance tests covering CORE-1 to CORE-7, CORE-9 to CORE-14, CORE-17, POL-1, POL-2 and ACT-1, each tagged with its requirement IDs exactly as `spec/index.md` lists them (a unit test checks that). Against `broken-service` with no faults, every test passes and none skips. An integration test reads the index to learn which tests should catch each fault switch, runs them with that switch on, and requires a failure: 23 switches are caught so far; the approver and Level 2 switches follow with their tests (K3-d2, K3-d3).

**Choices (open to owner review):**

- **New optional config inputs:** `gated_actions[].alternate_paths` (CORE-1), `gated_actions[].state_change` with a `{marker}` placeholder (CORE-11, CORE-14), `unlisted_action` (CORE-2), and `tokens` naming environment variables for a valid token, a token for another service, and two RFC 8693 delegated tokens with different actors (CORE-10). A test whose input isn't configured is skipped with its reason, and a skip still blocks the level, so adopters are pushed to configure everything.
- **Reset between tests:** the reset hook gains `scope: "tickets"`, which keeps the passkeys and resets everything else; the suite calls it after every test, so pending caps and leftover tickets don't leak between tests.
- **Black-box limits, stated in the tests:** CORE-17 (atomic consume) is checked by 20 concurrent retries and the ticket ending `consumed`; the full check is `broken-service`'s `execute_outside_consume` switch. CORE-6 (entropy) checks that ticket IDs differ in at least 22 base64url characters (132 bits), not true randomness. CORE-7 waits for expiry only when `hooks.ticket_lifetime_seconds` is 60 or less. ACT-1 reads the class from the audit export.
- **`broken-service`:** RFC 8693 token exchange on its token endpoint (delegated tokens carry `act`; their requester includes the actor) and the `ignore_actor_in_requester` switch, now built (54 switches).
- **Fault checks pass if any listed test fails.** A stricter one-test-per-switch check, and running every switch in CI, come with the CI self-test (K3-f).

## 2026-12-01: Test catalogue, part 2: the approver (K3-d2)

**Delivered:** 22 conformance tests covering APR-1 to APR-5, APR-9 to APR-12 and CORE-8 (the state machine), tagged as `spec/index.md` lists them. Against `broken-service` with no faults, all 56 tests pass and none skips; 38 fault switches are now caught, including all 15 approver switches.

**Choices (open to owner review):**

- **A lab in the `webauthn-virtual` driver.** The approver tests have to send what a conforming approval page never would: one ticket's assertion to another ticket, an assertion without user verification, a used challenge, no CSRF token. The driver gains low-level steps (open a page, read its CSRF token, post to an endpoint, make an assertion or a registration) that run in the browser on the target's origin, with its real cookies and WebAuthn. The suite stays black-box: it only uses the service's own pages and endpoints. With the `manual` driver these tests are skipped.
- **New optional config inputs:** `approver.endpoints` (the approval endpoints, with defaults matching the OpenAPI contract), `approver.credential_add` (the gated route for adding a passkey, with `{challenge_id}` and `{registration}` placeholders), and `gated_actions[].profiles` (APR-11).
- **Unverified assertions.** The lab asks for user verification as "preferred", and as "discouraged" only when a test wants an unverified assertion: with "preferred", Chrome refuses outright when verification fails, so the server never sees the assertion it must refuse.
- **Lab passkeys aren't discoverable.** An authenticator keeps one discoverable passkey per site and user, so a second discoverable passkey would replace the account's first. The lab registers second passkeys as non-discoverable to keep both.
- **Black-box limits, stated in the tests:** APR-2's "another account" check reads the CSRF token from the primary's ticket page as the secondary account, which a conforming gate hides; the full check is the `any_account_approval` switch. APR-10's hidden-ticket check compares the status for another account's ticket with an unknown ticket's.
- **`broken-service`:** the `token_can_approve` switch (APR-12), now built (55 switches); the two ACT-4 switches follow with the Level 2 tests (K3-d3).

## 2026-12-02: Test catalogue, part 3: Level 2 (K3-d3)

**Delivered:** 21 conformance tests covering CORE-15, CORE-16, CORE-18, CORE-19, APR-6, APR-7, ACT-2 to ACT-4 and AUD-1 to AUD-6. The catalogue now has 75 tests and covers every Level 1 and Level 2 requirement; against `broken-service` with no faults the suite reports Level 2, and all 57 fault switches are caught. **Correction:** K3-d1 delivered 32 tests, not 34 as its entry above says, so the catalogue after K3-d2 had 54, not 56.

**Owner choices (2026-12-02):** agent evidence comes from config headers (`actor.declare_headers`, `actor.suspicious_headers`), not a hook; ACT-4's "unvalidated act" is tested with forged bearer JWTs (unsigned, and signed with a random key) that must be refused; observe mode is checked in a second run against the service in observe mode, with adopter-declared probe requests.

**Choices (open to owner review):**

- **Not applicable.** A test can now report `n/a` when its requirement covers a feature the service doesn't offer: observe mode (no observe-mode run), delegated tokens (no `tokens.delegated_env`), device mode (the policy doesn't set it), an append-only audit store. A requirement whose tests are all `n/a` doesn't block a level. Without this, a service without observe mode or token exchange could never reach Level 2, though the specification makes those requirements conditional. The cost: an adopter can leave a feature out of the config; the report shows every `n/a` with its reason.
- **Observe-mode runs** (`gate.observe_mode: true`) run only the observe-mode test, as other tests would see non-critical gated actions run. The end time resuming enforcement by itself (CORE-16 item 3) and the alert (item 5) are left to the assessor.
- **Specification, AUD-4:** the chain hash is now defined as base64url(SHA-256(JCS(previous record))), the same method as CORE-5, so the suite (or anyone) can check a chain. Before, the specification said only "the hash of the previous record".
- **Rate limits:** the tests send one request more than the declared limit. Per-user and per-address limits can't be told apart from one address, so the per-address limit is the assessor's to check. The reset hook now also clears per-address counters (hooks contract updated), and the integration test runs `broken-service` with limits of 40 a minute.
- **SHOULD items:** the confirmation code and the decline cool-down (APR-7) skip, with the reason, when a service doesn't offer them; APR-7 still passes on its pending cap, the MUST at Level 2.
- **Black-box limits, stated in the tests:** the forged JWTs name the primary account by its user name, so a service whose `sub` is an internal ID refuses them either way; AUD-2 checks for the secrets the suite holds (cookies, passwords, bearer tokens, the test key), not enrolment codes or assertions; AUD-3 checks the suite's own addresses against clear text and plain SHA-256, SHA-1 and MD5 hashes; AUD-6 treats lists and objects in the signal headers as raw data.
- **APR-8** (attestation, a MAY, in no level) has no test yet.
- **`broken-service`:** the `ignore_act_claim` and `trust_unvalidated_act` switches (ACT-4), 57 in all.

## 2026-12-03: Attested authenticators for critical actions (APR-8 at Level 2)

**Decision (owner, 2026-12-03):** APR-8 changes from a MAY in no level to a **Level 2 MUST for `critical` actions**:

- The gate refuses an approval of a critical action unless the credential's registration carried a full attestation that verified against a trust anchor in the service's declared attestation policy.
- `none` attestation, self-attestation and chains to other anchors can't approve critical actions. A service may refuse them at registration instead.
- The service must offer an accessible fallback route for people without an attested authenticator. The route is an approver profile the policy names, it is audited, and it is never available in the requesting session.
- Test anchors are trusted only while the test-mode hooks are on.
- Other actions may still be approved with unattested passkeys.

**Why:** the owner asked whether an agent could copy or imitate the person's passkey. It can't extract a passkey from secure hardware. But an agent driving the person's computer can create a **software** passkey on the real origin. That passkey signs real assertions and reports user verification however it likes, so it passes APR-1 to APR-3 and APR-2's user-verification check. Only attestation lets the server tell it apart, and as a MAY it was required at no level.
**Cost, accepted by the owner:** synced passkeys (iCloud Keychain, Google Password Manager) send `none` attestation. So at Level 2, people need a security key, a device-bound authenticator that attests, or the fallback route. A service relying on synced passkeys alone can't reach Level 2.
**Not fixed by it (stated in the spec):** an agent that knows the device PIN, where the authenticator accepts one (APR-6 already prefers biometrics), and a person approving without reading (APR-4, APR-6, APR-7).
**Owner choices:** a Level 2 MUST with a fallback (not an optional badge, not Level 3); the suite tests it with a test-only anchor; a separate PR before K3-e.

**Delivered:**

- **Specification:** APR-8 rewritten (HGK-Approver), and the WebAuthn profile registers with `attestation: "direct"` (section 4.1). The index's Level 2 row, the PRD and the architecture are updated.
- **Test `approver.attestation`:** a software authenticator in the suite (`conformance/src/runner/soft-authenticator.ts`, no dependencies) registers the primary account's first passkey three ways: no attestation, self-attestation, and a certificate from an untrusted root. It tries to approve a critical action with each, and then the suite's own passkey must still approve one. The forged passkey is the account's first, so a cooling-off period (APR-9) can't be the reason the approval is refused. Afterwards the primary account's own passkey is enrolled again.
- **Test anchor:** Chrome's virtual authenticator attests with a fixed key, but its self-signed "Chromium Batch Certificate" is regenerated on every run, so the anchor is the key rather than a certificate: `conformance/fixtures/test-attestation-key.pem`. Its private key is public (it is in Chromium), which is why the spec allows test anchors only in test mode. The assessor checks that.
- **`broken-service`:** asks for direct attestation and records whether each credential's `x5c` key is a trusted test key. It trusts test keys only in test mode and no production roots, since it's a demo. It refuses critical approvals without one with `not_attested`, and gains the `accept_unattested` switch (58 in all). Its own test authenticator attests with a key generated on each run.

**Sources:**

- Apple developer forums: iCloud Keychain passkeys return `none` attestation with an all-zero AAGUID ([thread 739004](https://developer.apple.com/forums/thread/739004)).
- FIDO developer list and the W3C WebAuthn adoption list: Google Password Manager passkeys carry no attestation, and there is no attestation model for synced passkeys ([fido-dev](https://groups.google.com/a/fidoalliance.org/g/fido-dev/c/nhpxExcofb8)).
- The FIDO Alliance Metadata Service ([fidoalliance.org/metadata](https://fidoalliance.org/metadata/)), and Yubico's guide to using it in a relying party.
- Checked locally: Chrome's virtual authenticator returns `packed` attestation with the same public key on every run.

The first two are developer reports, not vendor documentation, so the behaviour may change. The specification relies on them only for the stated cost.

## 2026-12-11: Conformance reports (K3-e1)

**Decision (owner, 2026-12-11):** the reports are built in two pull requests. K3-e1 writes the HTML, JSON and JUnit XML reports with each test's result, reason and timing. K3-e2 records each request and response, redacts secrets (design.md section 1), and shows them in the report's Evidence panel.

**Why:** the reports are usable sooner, and the redaction code, which is security-sensitive, gets its own review.

**Choices made in K3-e1 (for review):**

- **`--report-dir <dir>`** writes all three files with fixed names (`hgk-report.html`, `hgk-results.json`, `junit.xml`), which `.gitignore` already covers. Without the option, no files are written.
- **A run that couldn't start still gets reports**, saying so plainly (design.md section 1). A config that is invalid or refused gets none: there is no target to report on.
- **One row per requirement** with all its tests, not one test per row as in the mockup: most requirements have several tests. Statuses also include `n/a` and not tested.
- **No MUST/SHOULD column:** the suite holds each requirement's level, not its keyword. The specification is the source.
- **"Reproduce this run"** shows the `node src/cli.ts` command until the Docker image exists (K3-f).
- **The config file's name and SHA-256** are recorded, not its path (which can name a person's home folder) or its contents.
- **The HTML page** is rendered when the report is written, and its script only filters and prints. Every value from the run is escaped (a test's reason can quote the target's replies), and a Content-Security-Policy blocks any external request.
- **CORE-19 warning:** when the exported policy's `gate.max_failed_attempts` is above 5, the terminal output and every report show a warning (HGK-Core CORE-19, HGK-Policy). It doesn't change the level.

## 2026-12-11: Report evidence and redaction (K3-e2)

**What:** each test records the HTTP exchanges the suite makes (`Client`, raw requests and test-mode hooks), and the reports show them in the Evidence panel. Recording uses Node's `AsyncLocalStorage`, so each test's exchanges stay apart without passing a recorder through the catalogue.

**Choices (for review):**

- **Redaction is by header, by body field and by value.** Headers: `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, `HGK-Test-Key`, `HITL-Ticket`, `X-HITL-Ticket`. JSON and form fields: passwords (and the configured `sign_in.password_field`), `code` and enrolment codes, any `*token`, `*secret`, `csrf*`, and WebAuthn `response`, `assertion`, `registration`, `signature`, `authenticatorData`, `clientDataJSON`, `attestationObject`. Values: the account passwords, the test key and the configured tokens, anywhere (URLs, bodies, headers, reasons), and anything shaped like a JWT. Test reasons are redacted the same way.
- **Ticket IDs in bodies are kept.** design.md says to redact `HITL-Ticket` values "after use": the header is always redacted, but ticket IDs in gated responses stay, because the evidence can't be read without them. Each is single-use, bound to its session and expired or reset by the end of a test run.
- **The browser's requests aren't recorded.** Approval-page steps run inside the browser (the approver driver); their evidence is the test's reason and the HTTP around them. Recording browser traffic could be added later.
- **Size limits:** the first 8 and last 2 exchanges per test, with a count of the rest; bodies cut at 2,000 characters. A full run's HTML report is about 330 KB.
- **Hidden direction characters** (U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069) are shown as code points in the HTML report, so the target's text can't reorder what an assessor reads.
- **Leak check:** the integration test fails if any test lacks evidence, or if any account password, the test key or a configured token appears anywhere in a full run's results.

**Limit:** redaction is by known names and values. A service that returns some other secret in a reply (a personal detail, an internal ID) will have it in the report, so the README asks adopters to review a report before sharing it outside their organisation.

## 2026-12-11: The suite's Docker image (K3-f, O4)

**Decision (owner, 2026-12-11, O4):** the image is `ghcr.io/WilsonWordsofWisdom/hgk-conformance`. Container image names must be lower case, so it is written `ghcr.io/wilsonwordsofwisdom/hgk-conformance`.

**Choices (for review):**

- **Base image:** `node:26-bookworm-slim`, pinned by digest, with Playwright's headless Chromium and its system libraries installed in the image. Not Playwright's own image: it doesn't ship Node 26, which the suite needs (`.nvmrc`, type stripping). Dependabot proposes base image updates.
- **Contents:** the suite's runtime dependencies from the lockfile (install scripts off), its source and the JSON Schemas. It runs as the unprivileged `node` user. `.dockerignore` lets in only what the Dockerfile copies, so `.env` files, history and reports never reach the build.
- **Running it:** `--config` defaults to `HGK_CONFIG`, which the image sets to `/config/hgk.config.yaml`, so only the config file is mounted. A report written in the image gives the `docker run` command to reproduce it.
- **Network:** a target on `http://localhost` is reached with `--network host` (Linux, or Docker Desktop with host networking turned on). Allowing other plain-http hosts, such as `host.docker.internal`, was not done: passkeys need a secure origin, so such a target couldn't run the approver tests anyway.
- **CI:** a new Suite image job builds the image and runs `scripts/image-self-test.sh` twice against `broken-service`: with no faults it must reach Level 2, and with `no_rate_limit` it must not. The script also fails if a report is missing or holds any of the run's throwaway secrets. The job only builds; it never pushes. Every fault switch is already checked by the integration tests in the Conformance suite job (step 8's check).
- **Not in this step:** publishing, image signing and the SBOM, which are the human-gated release (K6).

**Local note:** on a network that inspects TLS (such as a corporate gateway), the image build can't download the browser until the gateway's CA certificate is trusted in the build. The Dockerfile doesn't add a way to do that; it was tested here with a build secret in a local copy of the Dockerfile.

## 2026-12-13: First run against the prototype (K4 step 2)

The suite was run against the prototype's `main` at `8baf07b` (K4-1 merged), before any fix, on a production build with a local Docker Postgres, `HGK_TEST_MODE=1`, 20-second tickets and system Chrome (`HGK_BROWSER_CHANNEL=chrome`: Playwright's own Chromium download failed on this network). Result: **Level 1 and Level 2 both FAIL: 31 pass, 18 fail, 22 skipped, 5 not applicable (76 tests).** The report is not committed (run data).

**A throwaway proxy sat between the suite and the app** (kept outside both repos), so the run could get past differences that would otherwise have stopped it at sign-in or enrolment. It renamed the registration and approval fields between the kit's snake_case and the prototype's camelCase, added the CSRF token the prototype requires, and copied `HITL-Ticket` to `X-HITL-Ticket`. No prototype code was changed.

### Differences found before the tests could run

| # | Difference | Side | Where it goes |
|---|---|---|---|
| D1 | The prototype refuses a state-changing request with no `Origin` or `Referer` (its control S2). The suite's client sent neither, as a browser always would. | **Suite wrong** | Fixed in this branch: the client sends `Origin` set to the target's own origin (`conformance/src/runner/http.ts`). |
| D2 | The prototype requires an `X-CSRF-Token` on every state-changing JSON request, with the token in a `csrf-token` meta tag on any signed-in page. The kit has no way to say how a suite finds it, so every gated action and the passkey enrolment got a 403 `csrf`. | **Open: owner decision** | Options: a config setting for it (header name, and the page and meta tag it is read from), or leave it to each service's driver. Needed before the prototype can pass without the proxy. |
| D3 | Registration uses `code` and `challengeId`; the kit's contract (`schemas/openapi.yaml`) uses `enrolment_code` and `challenge_id`. The approval endpoints differ the same way. | Prototype (the contract is the kit's) | K4 step 3.4, with the passkey work. |
| D4 | The prototype's approval routes are `/api/hitl/{id}/...` and its buttons have no IDs. | Neither: config | `hgk.config.yaml` needs `approver.endpoints`, and `approve_button` and `decline_button` set by text. The prototype's own file is updated in its first fix PR. |
| D5 | The prototype redeems with `X-HITL-Ticket`, not `HITL-Ticket`. It hides seven further failures (CORE-7, CORE-8, CORE-9, CORE-10, CORE-11, CORE-17, AUD-2) until it is fixed. | Prototype | Step 3.1, as planned. |
| D6 | The suite's `ticket_lifetime_seconds: 6` is too short for approving through a real browser page here: the ticket expired first. | Config | The prototype's config uses 20 seconds. |

### The work list: 18 failures, by planned fix group

**3.1 Gate, tickets and responses:**

- `tickets.hash-covers-method-route-query` (CORE-5): a ticket approved for a request with a query string was redeemed without it.
- `tickets.duplicate-keys-refused`, `tickets.non-canonical-refused` (CORE-5): a body with duplicate member names, or `1e999`, was accepted and gated, not refused. **To investigate first:** the RFC 8785 refusals were merged (prototype PR #19), so the refusal may happen on a later step than the suite expects.
- `responses.gated-shape` (CORE-12): `resume.retry_with_header` isn't `HITL-Ticket` (D5).
- `responses.outcomes-shape` (CORE-12): an unknown ticket gave 409, not 404.
- `responses.configured-origins` (CORE-13): the gated response has no `continue_url`.

**3.2 Policy:**

- `policy.export-valid`, `policy.reserved-actions-critical` (POL-1): no `approver_credential_add`, `approver_credential_remove` or `recovery_change` actions; `critical` is not in the kit's shape; `gate.profiles` is missing and its other fields differ.
- `approver.policy-version-recorded` (APR-11): there is no `ticket_created` record to hold the policy version (also needs 3.6).

**3.3 Approver:**

- `approver.summary-from-ticket` (APR-4): the approval page shows a value taken from its URL.
- `approver.page-headers` (APR-10): `Referrer-Policy` isn't `no-referrer`.
- `approver.wrong-account-hidden` (APR-10): another account gets 200 for the ticket's page.
- `approver.pending-cap` (APR-7): six tickets were pending for one account; the cap is at most 5.

**3.4 Passkeys:**

- `approver.attestation` (APR-8): a passkey with no attestation approved a critical action.

**3.5 Limits:**

- `limits.ticket-creation-rate`, `limits.approval-attempt-rate` (CORE-15): 11 requests in a minute were all accepted; the prototype has no per-minute limit for either (the config declares 10).
- `limits.failed-approval-attempts` (CORE-19): after 5 failed attempts the ticket is still pending, not rejected for `too_many_attempts`.

**3.6 Audit:**

- `audit.records-complete` (AUD-1): the audit export has no `ticket_created`, `ticket_superseded`, `ticket_approved`, `redemption`, `ticket_consumed`, `decline` or `approval_attempt` records (the prototype's log only records decisions).

### Not yet tested: 22 skipped, 5 not applicable

Level 1 shows 4 requirements "not passed yet" and Level 2 shows 9, because of skips. Most skips are config the prototype's file leaves out, so closing them is config work for step 3, not a prototype fix:

- `tokens` (CORE-10, APR-12, ACT-4) and `actor` headers (ACT-2, ACT-3, APR-6, AUD-6): need a way to get tokens and declare an agent. Step 3.6.
- `state_change` (CORE-11, CORE-14, APR-10 unusual characters), `alternate_paths` (CORE-1) and `unlisted_action` (CORE-2): need the prototype's own request shapes.
- `inject` (CORE-3, AUD-5): the prototype has no failure-injection hook. Not built.
- `credential_add` (APR-9): arrives with step 3.4.
- `disallowed-profile` (APR-11): needs a gated action whose profiles exclude `webauthn`, after 3.2.
- Skipped as SHOULDs the prototype doesn't do: confirmation code and decline cool-down (APR-7).

**Next:** the prototype's config fix (D4, D6) and 3.1. D2 needs an owner decision first.

## 2026-12-14: Group 3.1 verified, and two more suite fixes (K4 step 3.1)

Prototype pull request: gate, tickets and responses (branch `feature/k4-3-1-gate-tickets-responses`). The suite's run against it: **37 pass, 12 fail** (was 31 and 18); the six failures in this group now pass, and the 12 left belong to groups 3.2 to 3.6.

| Failure closed | Fix in the prototype |
|---|---|
| `tickets.hash-covers-method-route-query` (CORE-5) | The approval hash covers the method and the query (names sorted, values as arrays, the volatile fields left out), as well as the action, resource, body and stored state. |
| `tickets.duplicate-keys-refused`, `tickets.non-canonical-refused` (CORE-5) | A strict JSON reader refuses duplicate member names and numbers outside the double range (`1e999`) before the body is used. The earlier RFC 8785 refusal only saw values after `JSON.parse`, which had already dropped duplicates and turned `1e999` into `Infinity`. |
| `responses.gated-shape` (CORE-12) | `resume.retry_with_header` is `HITL-Ticket`. The gate accepts `HITL-Ticket`, `X-HITL-Ticket` and the `hitl_ticket` form field, and refuses a request naming two different tickets without redeeming either (HGK-Core 5.3). |
| `responses.outcomes-shape` (CORE-12) | An unknown ticket gives 404; the other `ticket_invalid` reasons stay 409. The `rate_limited` body also gains `retry_after`. |
| `responses.configured-origins` (CORE-13) | Not a prototype fault: see D7. |

**Choices (for review):**

- **A request naming two different tickets is refused with the same 400 `invalid_input` as other unusable requests,** not a new outcome: the spec has no outcome for it, and `ticket_invalid`'s reasons describe one ticket.
- **The hash's route is still the action name.** The spec says route template and resource ID; the prototype has one action per route template and keeps the resource ID separately, so they are equivalent here.
- **Web flows are unaffected.** The hash now includes the method, so a ticket created by an API `PUT` can't be redeemed by the web form's `POST`. The end-to-end specs for the gate, handoff, autoresume, journey, handover and approval pass.

**More suite fixes, found while verifying (both in the same kit pull request as D1):**

- **D7:** the suite's `raw()` helper (used where a test forges `Host` headers) sent no `Origin`, so the prototype refused it before reaching the code CORE-13 tests. It now sends the target's origin on state-changing requests.
- **D8:** once those requests got through, the prototype saw the primary session's client change (`client_context_changed`, its handover detection) and escalated it to `handover_suspected`, so later tests on that session were treated as an agent's. Cause: `fetch` sent `User-Agent: node` and `http.request` sent none. Every request from the suite now sends `User-Agent: hgk-conformance`.

**Still open:** D2 (CSRF token config) and the prototype's own passkey wire format (D3).

## 2026-12-15: Group 3.2, policy (K4 step 3.2)

Prototype pull request: the policy to the kit's format (branch `feature/k4-3-2-policy`). The suite's run against it: **39 pass, 10 fail** (was 37 and 12). `policy.export-valid` and `policy.reserved-actions-critical` (POL-1) now pass.

| Failure | Fix in the prototype |
|---|---|
| `policy.export-valid`, `policy.reserved-actions-critical` (POL-1) | The policy lists the three reserved actions (`recovery_change`, `approver_credential_add`, `approver_credential_remove`) under `actions` and `critical`, never allowed. `gate` uses the kit's shape: `profiles: [webauthn]` replaces `methods: [passkey, device]`, and the unused `human_fresh_auth_skip_seconds` is gone. Version 2. |
| `approver.policy-version-recorded` (APR-11) | **Half done.** Tickets now record the policy version and the allowed profiles at creation, and the approve route refuses a method whose profile the ticket doesn't allow. The suite's check reads a `ticket_created` audit record, which the prototype can't write until group 3.6, so it still fails. |

**Also:** the prototype's start-up now refuses a policy that breaks POL-1 (a class looser than `unknown`, or a reserved action missing, not critical or allowed). Before, only the suite's check of the exported policy caught that.

**Choices (for review):**

- **The recovery-contact action is renamed `update_contact` to `recovery_change`,** the reserved name, rather than listing both. The MCP tool keeps its name `update_contact` (agents already use it); only the policy action, and so the `denied` response's `action`, the journey page's error key and the Poppy task list, change.
- **The two credential actions are in the policy before their routes are gated.** They are never allowed, and denied to declared and suspected agents, so listing them changes nothing today. The route-coverage and snapshot tests name them as exempt, with the reason; step 3.4 (APR-9) removes the exemption.
- **`passkey` and `device` both map to the `webauthn` profile.** A passkey on the same device or on the person's phone is the same profile; the cross-device rules are APR-6.
- **Migration `0008`** adds two nullable columns to `hitl_tickets` (`policy_version`, `allowed_profiles`). Tickets made before it have neither, and are treated as allowing `webauthn`, what the service offered then. Per the prototype's README, it is applied by hand with `npm run db:migrate` before merging.
- **Not added to the policy:** `max_pending`, `credential_cooling_off_seconds`, `max_failed_attempts`, `decline_cooldown_seconds`, `cross_device`. They belong with the behaviour in groups 3.3 to 3.5, and listing them earlier would claim limits the prototype doesn't enforce.

**Still skipped:** `approver.disallowed-profile-refused` needs a gated action whose profiles exclude `webauthn`; the prototype has none, so the refusal is covered by its own end-to-end test (a ticket made to allow only `oidc` can't be approved with a passkey).

## 2026-12-15: Group 3.3, approver (K4 step 3.3)

Prototype pull request: the approval page and the approval-fatigue limits (branch `feature/k4-3-3-approver`). The suite's run against a production build: **45 pass, 6 fail** at Level 2. The group's five tests now pass: `approver.page-headers`, `approver.wrong-account-hidden`, `approver.confirmation-code`, `approver.pending-cap` and `approver.decline-cooldown`. The six that still fail belong to groups 3.4 to 3.6.

| Failure | Fix in the prototype |
|---|---|
| `approver.page-headers` (APR-10) | `/approve/*` sends `Referrer-Policy: no-referrer`. The page also redirected nothing before; now a request with a query string gets a redirect to the clean URL (built from `APP_ORIGIN`), because Next.js copies the request URL into the page's HTML. |
| `approver.wrong-account-hidden` (APR-10) | A signed-in account that doesn't own the ticket gets the same 404 as a ticket that doesn't exist. Before, it saw "belongs to another account", which confirmed the ticket was real. Someone signed out sees the same generic sign-in prompt for any ticket ID. |
| `approver.confirmation-code` (APR-7) | Each ticket gets a 4-character code (no look-alike characters, from the CSPRNG, unrelated to the ticket ID). It is in the gated response (`confirmation_code`), on the approval page, on the phone page, and on the requesting screen's handoff panel. |
| `approver.pending-cap` (APR-7) | At most `gate.max_pending` pending tickets per account. A request over it gets `rate_limited` with `retry_after` and no ticket is created. The count and the insert run under one per-user database lock, so two requests at once can't both pass. |
| `approver.decline-cooldown` (APR-7) | After the person declines, new requests for the account get `rate_limited` for `gate.decline_cooldown_seconds`. A superseded ticket is not a decline. |

**Choices (for review):**

- **The cap and the pause are in the policy file, with defaults.** `gate.max_pending` (1 to 5; the kit's limit is 5, recommended 3) and `gate.decline_cooldown_seconds` (recommended 120; 0 turns it off). The prototype ships 3 and 120, and applies those if the file sets neither, because different systems will enforce their rules differently. The policy version is now 3.
- **`Origin: null` is accepted on the approval endpoints** when the session's CSRF token is valid. With `Referrer-Policy: no-referrer`, browsers send `Origin: null` on same-origin form posts and fetches, so the old same-origin check would have refused every real approval. The CSRF token, not the origin, is what protects them.
- **Migration `0009`** adds the nullable `confirmation_code` column. Tickets made before it have no code. Apply it by hand with `npm run db:migrate` before merging.
- **The test suites needed a way past the cap.** The integration and end-to-end tests make many tickets for one account; they clear tickets before each test, and the tests that make several at once pass a policy with a higher cap.

**Not done, still open in this group:**

- `approver.unusual-characters-blocked` (APR-10) skips: it needs a `state_change` for a gated action in the config, and the prototype's page doesn't yet block bidirectional and confusable characters in the summary.
- `approver.cross-device-session-mode` (APR-6) skips: it needs `actor.declare_headers`. The prototype lets the approval happen from the same session as the agent's request; refusing that changes many end-to-end tests, so it is its own change.

## 2026-12-16: Group 3.4, passkeys (K4 step 3.4)

Prototype pull request: field names, attestation and gated credential changes (branch `feature/k4-3-4-passkeys`, three commits). The suite's run against a production build: **49 pass, 5 fail** at Level 2 (was 46 and 5 before part 3). `approver.attestation` (APR-8) and the three APR-9 tests (`credential-change-gated`, `credential-notice`, `cooling-off`) now pass. The five failures are for groups 3.5 and 3.6: `approver.policy-version-recorded`, `audit.records-complete`, `limits.ticket-creation-rate`, `limits.approval-attempt-rate`, `limits.failed-approval-attempts`.

| Part | Fix in the prototype |
|---|---|
| **D3, field names** | Registration and approval routes use the kit's `enrolment_code`, `challenge_id` and `credential_id`. The suite's proxy no longer renames fields; it only adds the CSRF token (D2). |
| **APR-8, attestation** | Registration asks for direct attestation and stores the attestation certificate's public key. A critical approval is refused (`not_attested`) unless that key matches a trust anchor in force at that moment. The anchors are declared in the policy file (`gate.attestation_trust_anchors`, empty for now); the suite's test key is trusted only while test mode is on. Passkeys registered before this count as unattested. Migration `0010`. |
| **APR-9, credential changes** | `approver_credential_add` (`POST /api/passkeys/add`) and `approver_credential_remove` (`DELETE /api/passkeys/{id}`) are critical gated actions. The first-passkey route takes an enrolment code only, and a code no longer adds a second passkey to an account that has one. A new passkey can't approve until `gate.credential_cooling_off_seconds` (default 86400, changeable in the policy file) has passed. Each add or removal records a notice (no sign-in link), shown on the Passkeys page and in the test hook. Migration `0011`. Policy version 4. |
| **APR-8 item 2, declared anchors** | The anchors are read from `gate.attestation_trust_anchors` in the policy file. Policy version 5. |

**Choices (for review):**

- **The attestation anchors first lived in the prototype's code,** because the kit's policy schema had no field and rejected unknown `gate` fields. That left the trusted list out of the exported policy and changeable only by a deploy. The kit now has an optional `gate.attestation_trust_anchors` (a list of `{ name, public_key_pem }`; HGK-Policy 1.1, `policy.schema.json`, two examples, changelog), and the prototype reads its anchors from the policy file again (kit commit `bd96778`).
- **No fallback route for people without an attested authenticator yet.** APR-8 item 3 asks for one. Until it exists, an account whose passkeys carry no trusted attestation can't approve critical actions. The suite doesn't test the fallback; it stays a known gap.
- **The demo sends no email or text.** A notice is recorded on the `in_app` channel and shown on the Passkeys page. A real service would also send it on the account's recovery channels.
- **The Passkeys page adds a second passkey in two steps.** It registers the passkey, shows a link to the approval page, and a "Finish adding" button completes it after an existing passkey approves. A Playwright-driven browser is classed a suspected agent and is denied the action, so the end-to-end test checks that denial; the approved path is covered by the suite.
- **Removing a passkey has an API route but no button yet.**

**Suite change, D9: the three APR-9 tests send their requests from the suite's HTTP client, not the Chrome page.** (Kit commit `ca9d4f6`; revert it with `git revert ca9d4f6`.)

- **Why:** the lab sent the registration options and the credential-add request from its Chrome page, which Playwright drives. The prototype classes a driven browser as a suspected agent and its policy denies suspected agents the credential-add action, so the add never reached the gate and the three tests failed with `403`. The spec only requires the action to be critical and gated; denying agents is stricter, and the suite shouldn't fail a service for it.
- **What changed:** the options and the gated add (and its retry with the ticket) now go through `ctx.as.primary`, one session. The browser still makes the registration response, which sends no request. Nothing else in the tests changed: the ungated route must still refuse, the add must be gated, an approval completes it, a notice must follow, and the new passkey must not approve during cooling-off.
- **Security posture:** unchanged for the kit and the prototype. No requirement is relaxed and the prototype keeps denying agents. The only thing the suite stops doing is incidentally exercising "a driven browser is refused", which the prototype's own end-to-end test covers and the kit doesn't require.
- **To go back:** revert the commit. The three tests then post from the lab page again and fail against a service that denies automated browsers, as they did before. No config or spec depends on it.
- **Rejected alternative:** gating (not denying) suspected agents for the credential-add action in the prototype. That would let an agent request a new passkey for the account; only a person's approval, the notice and the cooling-off would stop it.

**Still open:** D2 (CSRF token config), the fallback approver profile (APR-8 item 3), a remove button on the Passkeys page, and groups 3.5 and 3.6. Two follow-ups from the anchors change: declaring anchors as certificate roots or the FIDO Metadata Service (APR-8 allows both; the new field is public keys only), and a suite check that the test key is not trusted outside test mode (APR-8 item 4; needs a run against a non-test-mode environment).

## 2026-12-17: Group 3.5, limits (K4 step 3.5)

Prototype branch `feature/k4-3-5-limits`. The suite's run against a production build: **52 pass, 2 fail** at Level 2 (was 49 and 5). The three limits tests (`limits.ticket-creation-rate`, `limits.approval-attempt-rate`, `limits.failed-approval-attempts`) now pass. The two failures left are for group 3.6: `approver.policy-version-recorded` and `audit.records-complete`.

| Control | What was wrong in the prototype | Fix |
|---|---|---|
| CORE-15, ticket creation | The code allowed 20 requests a minute per account while the prototype's suite config declared 10. | The config now declares 20 (see choices). |
| CORE-15, approval attempts | The limiter counted only refused attempts, and its 429 body was `{ "error": "rate_limited" }`, which isn't the kit's `rate_limited` outcome. | Every approval submission counts. The 429 carries the kit's body (`status`, `message_for_user`, `retry_after`) and a `Retry-After` header; the old `error` field stays for the approval page. |
| CORE-15, network addresses | IPv6 addresses were used whole, so one network could use many addresses. | IPv6 addresses are grouped by their /64 prefix before they are hashed. IPv4 is unchanged. |
| CORE-19 | Nothing limited failed attempts on one ticket. | `hitl_tickets.failed_attempts` (migration `0012`). A refused approval submission adds one; at `gate.max_failed_attempts` (new in the policy file, default 5, policy version 6) the ticket becomes `rejected` with reason `too_many_attempts`. The approval page, phone page and console show it. |

**Choices (for review):**

- **Ticket creation limit: the config was changed, not the code.** The spec lets the deployment set the limit and requires it to be declared, so 20 declared and enforced is conformant. Lowering the code to 10 was the alternative; it was not chosen because it would also refuse people who make a few legitimate requests in a minute.
- **Approval attempts: every submission counts, not only refused ones.** The spec says attempts. A person approving makes one or two, so the limit of 10 a minute leaves plenty of room.
- **Which refusals count toward a ticket's cap:** a malformed body, a disallowed profile, a bad or reused challenge, an unknown credential, a credential in its cooling-off, a failed attestation check and a failed assertion. Submissions to a ticket that is already decided or expired don't count.
- **Rate limits themselves are still constants in the prototype** (declared in `hgk.config.yaml`). Only the per-ticket cap is in the policy file, because the spec puts it there.

**Still open:** group 3.6 (audit records, AUD-1 and the `ticket_created` record), plus the items from 3.4.

## 2026-12-17: Group 3.6, audit records (K4 step 3.6)

The prototype wrote no audit records for what happens to a ticket, so `approver.policy-version-recorded` (APR-11) and `audit.records-complete` (AUD-1) failed. The suite's run against a production build: **54 pass, 0 fail**, 17 skipped and 5 not applicable. The failures that were left after 3.5 are gone. "Level 2: not passed yet" now means only the skipped tests (see below).

| Part | Fix in the prototype |
|---|---|
| **Ticket events** | `request_log` gets two columns, `event` and `policy_version` (migration `0013`). The ticket service writes a record in the same place it changes the ticket: `ticket_created` (with the policy version), `ticket_superseded`, `ticket_approved`, `decline`, `ticket_rejected` (with its reason, for example `too_many_attempts`), `ticket_expired`, `redemption` (success or the failure reason) and `ticket_consumed`. |
| **Approval attempts** | Every submission to the approve route is recorded as `approval_attempt`, with the ticket's policy version. |
| **Redemptions refused early** | A ticket the gate refuses before redeeming (unknown, another session's, used, declined, expired) is also recorded as `redemption`. An unknown ID is stored only if it has the shape of a ticket ID. |
| **Export** | The test hook maps `event` straight through and adds `policy_version`. Rows with a policy decision stay `decision`; rate-limited rows stay `rate_limited`. |

**Choices (for review):**

- **One table, not a second log.** The new events go into `request_log`, which already holds decisions and rate limits, so one export shows the whole trail. The guard's own tests and the "action finished" lookup now ignore rows that carry an `event`.
- **Ticket events have no actor class.** The export leaves `actor_class` out for them, because the person approving isn't the class that made the request. `actor.default-unknown` read the field as "present" when it was `null`, and failed until it was omitted. This is a prototype fix; the suite is unchanged.
- **Not written yet:** `credential_added`, `credential_removed`, `recovery_changed`, `observe_mode_on`/`off` and `policy_loaded` (AUD-1 items 6 to 8). No test needs them now, but a real Level 2 claim does. They stay open.
- **AUD-3** (network address as a keyed HMAC that names its key) is still open: the prototype's address hash works but records no key ID. `audit.ip-not-reversible` passes.

**Still skipped (17), with what each needs:** `approver.unusual-characters-blocked` (a `state_change` for a gated action), `approver.disallowed-profile-refused`, `approver.token-cannot-approve` (`tokens.valid_env`), the actor tests (`actor.declare_headers`, `tokens.delegated_env`), `audit.write-failure-blocks` (an inject hook) and `audit.evidence-minimised` (`actor.suspicious_headers`). These are configuration and hooks for the next K4 steps, not failures.

## 2026-12-24: Token tests over MCP (K4 step 3.7)

The four token tests (`tickets.foreign-token-refused`, `approver.token-cannot-approve`, `actor.delegated-token-is-agent`, `actor.unvalidated-act-ignored`) and `tickets.other-actor-refused` were skipped or not applicable against the prototype, because they sent a bearer token to the gated action's REST path and the prototype's bearer tokens only work at its MCP endpoint (its REST routes use session cookies, and its tokens are issued for the `/mcp` audience). The suite's run against the prototype with the new config: **65 pass, 0 fail**, 8 skipped, 3 not applicable (was 60 pass and 11 skipped).

**Options considered:** (1) mark the tests not applicable, which leaves the real token surface untested; (2) make the prototype accept bearer tokens on its REST routes, which adds attack surface only for the tests; (3) teach the suite to make the same requests as MCP tool calls. The owner chose 3.

**What changed in the suite:**

- **Config:** an optional `mcp` section (`path`, `tools` by gated action name, `ticket_argument`, `status_tool`). `schemas/hgk-config.schema.json`, the loader (a tool for an action that isn't gated is refused), the sample config and the README describe it.
- **Runner:** a request sent with a bearer client (`tokens.*_env`) goes to `mcp.path` as a stateless `tools/call` when the action has a tool. The tool's structured result is read as the REST reply it stands for: `requires_human_approval` keeps the gated status, `denied`, `rate_limited` and `ticket_invalid` keep 403, 429 and 409, another tool error is 400. A token client reads its ticket's state with the status tool, since the status endpoint answers only the requesting session. A service with no `mcp` section behaves as before (REST), which `examples/broken-service` still passes with every fault switch.
- **Tests changed:** `actor.unvalidated-act-ignored` builds its forged-JWT client through the context so it takes the same route. No expectation in any test changed.

**Prototype:** `scripts/hgk-tokens.ts` mints the tokens through the real OAuth code flow and prints `export` lines (a second client for the other actor, and a token signed with the service's key for another audience). `hgk.config.yaml` declares `tokens` and `mcp`.

**Choices (for review):**

- **The prototype's actor is the OAuth client,** so "another actor, same user" is a second client for the same account. The config's comment for `other_actor_env` says "same client and user, another actor"; a service whose actor is the client can't produce that, and the second-client token tests the same rule (the ticket is bound to the requester).
- **`delegated_env` is the ordinary valid token,** because every token the prototype issues carries an `act` claim naming the client.
- **Only `pay_fee` has an MCP tool in the config.** `recovery_change` and the other actions aren't sent over MCP; the tests that need a token use the first gated action.
- **The foreign token** is signed with the service's own key but for another audience, so only the audience check can refuse it.

**Still open:** what the suite doesn't cover is a token on the prototype's REST routes (they don't accept one, so that is correct), and the MCP route's own tools beyond the one mapped action.

## 2026-12-24: Alternate routes and an unlisted action (K4 step 3.8, part 1)

`gate-coverage.no-bypass-routes` and `policy.unlisted-action-denied` were skipped because the prototype's config had no `alternate_paths` or `unlisted_action`. Against the prototype with both added: **67 pass, 0 fail**, 6 skipped, 3 not applicable (was 65 pass and 8 skipped).

**Alternate routes:** the prototype has one real case. `delete_application` has two routes, `POST /api/applications/{id}/delete` for forms and `DELETE /api/applications/{id}` for JSON callers. It is now a gated action with the DELETE route as its alternate path, so the suite checks that both are gated. This also adds a second gated action to every test that loops over them.

**Unlisted action:** the prototype has no unlisted mutating route by design (`tests/unit/guard-coverage.test.ts` fails the build if one exists), so there was nothing real to probe. Options considered: a test-mode-only probe route (chosen by the owner), declaring the test not applicable, or leaving it skipped. The probe is `POST /hgk-test/unlisted-probe`, outside `app/api`. It runs the real `journeyAction` and guard under an action the policy doesn't list, so the suite sees the denial over HTTP. It is a bare 404 unless test mode is on and the environment isn't production, and its action does nothing.

**Choice for review:** the probe doesn't require `HGK-Test-Key`, because the suite sends `unlisted_action` as an ordinary request without the key. It is limited to test mode and only ever denies.

## 2026-12-24: A passkey can't approve an oidc-only action (K4 step 3.8, part 2)

`approver.disallowed-profile-refused` was skipped because no prototype action listed a profile without `webauthn`. With one added the suite gives **68 pass, 0 fail**, 5 skipped, 3 not applicable (was 67 pass and 6 skipped).

**What the prototype already did:** the guard stores the profiles the policy allows on each ticket, and the approve route refused a passkey with `profile_not_allowed`. Its own e2e test only checked that by editing a ticket's profiles in the database.

**Options considered** for what the policy entry should be: (1) a test-mode probe route with a test-only action; (2) restrict a real route's action; (3) build a real second approver profile first (the APR-8 fallback gap). No real route was free to restrict, since each is either gated by the core journey, critical and reserved, or not gated. The owner chose to restrict the JSON delete route.

**What changed in the prototype (policy version 6 to 7):**

- `DELETE /api/applications/{id}` now uses its own action, `delete_application_json`, listed in the policy like `delete_application` but with `gate.action_profiles: [oidc]`. JSON callers can't delete until an OIDC approver exists; the form route (`POST .../delete`) is unchanged.
- The WebAuthn options route refuses a passkey for such a ticket (403 `profile_not_allowed`), and the approval page shows a notice instead of the passkey button. Before, only the final approve step refused, so a challenge was issued for an approval that could never succeed.
- `hgk.config.yaml` lists `delete_application_json` with `profiles: [oidc]`. The form route's action keeps the JSON route as an alternate path.

**What changed in the suite:** `gate-coverage.every-action-gated` sent every gated action in a row, each leaving a pending ticket, so a fourth action hit the prototype's pending cap of 3 (APR-7) and failed. It now clears the primary account's tickets through the reset hook between actions. No expectation changed.

**Choice for review:** the prototype's e2e test of this rule now checks the options-route refusal and the page notice. The approve route's own `profile_not_allowed` check is still in the code but no longer reached by that test, because the options route refuses first.

## 2026-12-27: CSRF token setting and the prototype CI job (K4 step 4)

**D2 (CSRF token) is closed.** The prototype requires an `X-CSRF-Token` on cookie-authenticated state-changing requests, with the token in a `csrf-token` meta tag on a signed-in page, and the suite had no way to find it. Until now the run against the prototype needed a throwaway proxy that added the token. A CI job can't rely on that.

**Options considered:** (1) a kit config setting; (2) commit the proxy as a CI helper, which leaves D2 open and ships a prototype-only hack; (3) have the prototype skip CSRF checks for test-mode requests, which weakens its protection. The owner chose 1.

**What changed in the suite:**

- **Config:** an optional `csrf` section (`page`, and `header` and `meta` with the defaults `X-CSRF-Token` and `csrf-token`). `schemas/hgk-config.schema.json`, the sample config and the README describe it.
- **Client:** a signed-in session client fetches `csrf.page` once per session, reads the `<meta>` tag, and sends the token on state-changing requests. It skips bearer-token clients, requests that already carry the header, and the approval endpoints. Those have their own token and rules (APR-10), and `approver.csrf` checks a request without it. The approval endpoints are taken from `approver.endpoints` (the part of each path before `{`).
- **Browser:** the virtual-authenticator driver's passkey enrolment and its in-page POSTs (`lab.post`) read the token from the page and send it the same way.
- **Tests:** `conformance/test/csrf.test.ts`. A service with no `csrf` section behaves as before, and `examples/broken-service` still passes.

**Prototype:** `hgk.config.yaml` declares `csrf` (`page: /`). The suite now runs against it with no proxy: **68 pass, 0 fail**, 5 skipped, 3 not applicable, in about 1.5 minutes. (Run the suite on a Mac under `caffeinate -i`: when the machine sleeps mid-run, tests that wait a few seconds take 17 minutes, sessions go stale and later tests fail for that reason alone.)

**The CI job:** `.github/workflows/prototype.yml`, manual only (owner's choice), with a `prototype_ref` input.

- It checks out the public prototype, starts its own pinned Postgres compose file, builds, migrates and seeds it, starts it in test mode, mints the tokens with `scripts/hgk-tokens.ts`, builds the suite image from this repository and runs it against the prototype's own `hgk.config.yaml`.
- Every secret is generated for the run with `openssl` and masked. The workflow stores none, and a final step fails the job if one appears in the reports.
- The ref input goes through the environment, not into the script text. Actions are pinned to commit SHAs. The prototype is installed with `npm ci --ignore-scripts`.
- The job fails if any test fails. It doesn't use `--require-level 2` yet, because the suite still skips tests the prototype can't run; switch it once the `state_change` tests do.
- The reports are kept as an artifact for 14 days, and the job summary shows the prototype's commit and the counts.

**Choices for review:**

- **The job has not been run on GitHub.** I could only run its steps in pieces locally, so the first run may need small fixes. In particular, `--ignore-scripts` on the prototype's install is untested.
- **The ref defaults to `main`,** so a result names the prototype commit it ran against only in the job summary.
- **Both test accounts share one password,** as in the prototype's own end-to-end tests, because the seed hashes one password for every demo user.

### Follow-up, 2026-12-28: the prototype job always tests the prototype's `main`

CodeQL raised two high alerts on `prototype.yml` ("cache poisoning via execution of untrusted code"): the job ran the prototype's code at a ref chosen through the `prototype_ref` dispatch input. Turning off `setup-node`'s cache and validating the ref didn't clear them. The owner chose to remove the input.

| | Always `main` (chosen) | Keep the input, drop `setup-node` | Dismiss the alerts |
|---|---|---|---|
| Removes the untrusted input | Yes | No | No |
| Likely to clear CodeQL | Expected (a constant ref has no taint source); confirmed only when CodeQL re-runs on the PR | Probably not: the alert names the checkout | Alerts stay on record |
| Cost | Can't test an unmerged branch from the Actions tab: change `ref:` on a kit branch and dispatch from it | Node version no longer pinned; may fall below the prototype's `>=22` | Owner action; leaves a known high alert |

**Real risk was already low** and stays so: only a maintainer can dispatch, the prototype repository is fixed, the token is read-only and not left in either checkout, the secrets are random per run, and the runner is a throwaway VM. What still runs is the prototype's merged `main`, which goes through pull-request review. The job summary records the commit it ran.

**Kept:** `package-manager-cache: false`, because the job runs another repository's code. **Removed:** the input, the ref check and the "ref asked for" line. The entry above describes the earlier design.

## 2026-12-28: Schemas checked against the prototype's live responses (K4 step 5)

K2 left the check of the kit's schemas against the prototype's real responses to K4. The suite already validated five of them on every run (the gated response, `denied`, `ticket_invalid`, `rate_limited` and the exported policy). Two had no live check, so this step adds one test for each, which also run against `examples/broken-service`.

**New tests:**

- `responses.status-shape` (CORE-12): reads the status endpoint for a pending, approved, consumed and declined ticket and validates each body against `ticket-status.schema.json`.
- `audit.records-match-schema` (AUD-1): validates every exported audit record, from an approved run and a decline, against `audit-record.schema.json`.

**One difference found, fixed in the prototype.** The prototype's status endpoint (`GET /api/hitl/{id}`) returned a `preview` object (title, amount, summary) to the requester. The schema allows no extra fields, and CORE-14 says the requester must never get the approval summary. The browser page that polls the endpoint reads only `state` and `reason`, so the prototype now omits `preview`. Its e2e test T11 had asserted the old behaviour, so it now asserts the opposite (no `preview`), and `gate.spec.ts` checks the owner's status has exactly `ticket_id`, `state`, `action`, `expires_at` and `reason`.

**Two mistakes in the new tests, fixed before merge.** Redeeming an approved ticket performs the action, and the prototype then refuses a new `pay_fee` request for the same application (409), so both tests now make every ticket first, redeem next, and decline last. A decline also pauses new requests for the account (APR-7), which is another reason to decline last.

**Not covered by a live check:** `hgk-authorization-details.schema.json` (the prototype's tokens don't carry authorization details) and the bodies of the registration and approval endpoints described in `openapi.yaml`. The suite exercises those endpoints and checks their behaviour, but doesn't validate their bodies against the OpenAPI description. A future step could do that.

**Results:** the suite against the prototype gives **70 pass, 0 fail**, 5 skipped, 3 not applicable (was 68 pass). The prototype's checks pass: vitest 492 of 492 and Playwright 71 of 71. The kit's checks pass, and the broken-service integration run passes 63 of 63. Run the prototype's Playwright and the suite only when the Docker Postgres clock matches the host's (`date -u` against `docker exec hitl-e2e-postgres-1 date -u`): a 16-minute drift after the Mac slept made tests stall for 17 minutes and fail, and restarting Docker Desktop fixed it.

## 2026-12-28: Release numbering changed to v1.0, v2.0 and v3.0

The owner changed the kit's release numbers: what the plan called v0.1, v0.2 and v0.3 are now **v1.0, v2.0 and v3.0**. The guide's status line already read 1.0.0, and the guide names OIDC step-up as planned for v2.0 and CIBA for v3.0.

**What changed:** the release labels in the PRD, architecture, implementation plan, specification, schemas, conformance README, security policy and guide; the draft version string `0.1.0-draft` became `1.0.0-draft` in the specification headers, `schemas/openapi.yaml`, the two package versions and the lock file; and the version on the report mockup.

**What did not change:** the entries above this one in this log. They are a record of what was decided at the time, so they still say v0.1, v0.2 and v0.3. Read them with this mapping: v0.1 is v1.0, v0.2 is v2.0, v0.3 is v3.0. The step names K1 to K6 are unchanged.

**Why:** owner decision. The first release is the 1.0 of the specification and guide, so later profiles and the reference SDK are major versions of it.

**Impact:** nothing in the tests or schemas read the version strings. A release tag and the suite image tag will use 1.0.0 (K6, human-gated).

**Trade-off to remember:** a draft marked 1.0.0 is easy to read as final. The status line still says Draft until the owner releases it, and the changelog is where the release is recorded.

## 2026-12-28: Implementation guide v1.0 (K5)

**Decisions (owner):**

- **One PR, one commit per chapter,** with follow-up commits for review changes.
- **Generic integration patterns** in chapter 4: no stack-specific code, only the kind of framework mechanism (middleware, filters, interceptors, decorators).
- **Decision-step layout** for chapters 3 to 8: numbered steps, a level table, a **Level:** line on each step, and a closing "Decisions to record". Chapter 4's nine steps are grouped as "decide first" (1 to 5) and "build in this order" (6 to 9).
- **Templates in `guide/templates/`:** a gating worksheet and a live-agent results template, which adopters copy into their own repositories.
- **Chapter 1 has no terms table;** the glossary is Appendix B in chapter 10.
- **Chapter 10 keeps the plan's numbering** for the appendices.
- **Rollout stays chapter 6 and testing chapter 7.** Chapter 6 says to run the conformance suite first, rather than renumbering the chapters.
- **Future release numbers appear only in chapter 9,** so the other chapters don't go stale when the plan changes.
- **Known limitations are stated as kit limits or as candidates for future releases.** None is committed to a release, and none adds a requirement without an owner decision.
- **Naming:** "conformance suite" for the automated tool and "live agent playbook" for testing by hand. Both are part of the kit, and only the conformance suite gives evidence for a level claim.

**Why:** readers act on the guide in the order of the decisions they make. Levels must be visible wherever a rule applies, and limits should read as scope, not as omissions.

**Evidence wording:** the guide describes the prototype only in words (chapter 10, Appendix C), with no run IDs or raw results. It makes no level claim for the prototype, and calls it the only real system tested. A pass is described as evidence, not proof.

**Alternatives:** per-stack code samples (rejected: too much to maintain, and the kit is stack-neutral); appendices without a chapter number (rejected, to keep the plan's structure); swapping chapters 6 and 7 (rejected: about 15 references would change for little gain).

**Open:** the read-through by the owner and one outside developer (O5). A script that checks Appendix A against `spec/index.md` is deferred to its own PR, because it touches CI.

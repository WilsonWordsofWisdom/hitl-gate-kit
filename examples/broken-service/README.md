# broken-service

**Status:** Draft · **Version:** 0.1.0-draft

> **Deliberately insecure when fault switches are on. Never deploy it.** It exists so the conformance suite can prove it catches each fault.

A small HGK gate in front of a toy invoices API. With every fault switch off it aims to meet the [HGK specification](../../spec/index.md); each switch breaks exactly one requirement. It is also the **reference implementation of the test-mode hooks**, which adopters can copy (contract: [`schemas/openapi.yaml`](../../schemas/openapi.yaml), tag "Test-mode hooks").

It was built in three parts (implementation plan K3 step 6): sign-in, the gate, tickets and hashing, responses, rate limits, the policy, audit and the hooks (K3-b1); the approval page, passkey approval and enrolment, and credential management (K3-b2); actor evidence, observe mode, the policy-engine stub and bearer tokens (K3-b3). All 58 fault switches are built.

## Run it

From the repository root, after `npm ci`:

```sh
export HGK_PRIMARY_USERNAME=alice@example.test HGK_PRIMARY_PASSWORD=<choose one>
export HGK_SECONDARY_USERNAME=bob@example.test HGK_SECONDARY_PASSWORD=<choose one>
export HGK_TEST_MODE=1 HGK_TEST_KEY=<at least 16 characters>
export HGK_TEST_ATTESTATION_KEY_FILE=$PWD/conformance/fixtures/test-attestation-key.pem # from the repository root
export HGK_FAULTS=allow_reuse,no_expiry   # optional: the faults to switch on
npm start --workspace examples/broken-service
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Listens on 127.0.0.1 only |
| `HGK_ORIGIN` | `http://localhost:$PORT` | The configured origin; links are built from it (CORE-13) |
| `HGK_ENVIRONMENT` | `test` | `test`, `staging` or `production`. Test mode refuses to start in production |
| `HGK_TEST_MODE` | off | `1` turns the test-mode hooks on |
| `HGK_TEST_KEY` | none | The `HGK-Test-Key` value; required in test mode, at least 16 characters |
| `HGK_FAULTS` | none | Comma-separated fault switches. An unknown switch stops start-up |
| `HGK_PRIMARY_*`, `HGK_SECONDARY_*` | none | The two accounts' usernames and passwords (required) |
| `HGK_TICKET_TTL_SECONDS` | policy (600) | A shorter ticket lifetime for tests |
| `HGK_GATE_STATUS` | `403` | Status of the gated response: `403`, `401` or `202` |
| `HGK_RATE_TICKETS_PER_MINUTE` | `10` | Ticket creation limit per user and per network address |
| `HGK_RATE_APPROVALS_PER_MINUTE` | `10` | Approval attempt limit per user and per network address |
| `HGK_TEST_ATTESTATION_KEY_FILE` | none | A PEM public key whose attestations are trusted in test mode only (APR-8): the suite's `conformance/fixtures/test-attestation-key.pem`. Without it, no passkey can approve a critical action |
| `HGK_OBSERVE` | off | `1` turns observe mode on (CORE-16); needs `HGK_OBSERVE_UNTIL` |
| `HGK_OBSERVE_UNTIL` | none | When observe mode ends, at most 24 hours ahead, for example `2026-11-30T18:00:00Z`. Start-up refuses a missing or later end time |

With faults on, it prints a warning listing them at start-up.

## What it serves

| Route | Action (policy) | Decision |
|---|---|---|
| `POST /login` | Sign in with form fields `email` and `password` | – |
| `GET /api/invoices/{id}` | `get_invoice` | Read-only, allowed |
| `POST /api/invoices/{id}/edit` | `edit_invoice` (`amount`, `payee`) | Allowed; changes the stored state |
| `POST /api/invoices/{id}/pay` | `pay_invoice` | Gated, critical |
| `POST /api/invoices/{id}/write-off` | `write_off_invoice` | Gated; only an `oidc` approval is allowed, which broken-service doesn't offer (APR-11) |
| `POST /api/invoices/{id}/archive` | `archive_invoice` | Not in the policy, so denied |
| `POST /api/account/credentials` | `approver_credential_add` (`challenge_id`, `response`) | Gated, critical: adds a second passkey (APR-9) |
| `POST /api/account/credentials/remove` | `approver_credential_remove` (`credential_id`) | Gated, critical |
| `POST /api/account/recovery` | `recovery_change` (`recovery_email`) | Gated, critical |
| `POST /webauthn/register/options`, `/verify` | Passkey registration; the first needs an `enrolment_code` (APR-5) | – |
| `GET /approve/{ticket}` | The approval page (APR-4, APR-10) | – |
| `POST /approve/{ticket}/webauthn/options`, `/approve`, `/decline` | Approval endpoints; need the page's `X-CSRF-Token` | – |
| `GET /hitl/tickets/{id}` | Ticket status, requester only | – |
| `POST /oauth/token` | A bearer token for an API or MCP client (`client_id`, `username`, `password`, optional `audience`, optional `agent: true` for protocol identity, standing in for an agent identity; for a real RFC 8693 delegated token use the token-exchange grant below) (CORE-10) | – |
| `POST /oauth/token` with `grant_type` `urn:ietf:params:oauth:grant-type:token-exchange` | RFC 8693 token exchange: `subject_token` (a user token) and `actor` give a delegated token with an `act` claim; its requester includes the actor (CORE-10) and it is a declared agent (ACT-4) | – |
| `GET /api/notices` | What signed-in users are told, including observe mode (CORE-16) | – |
| `/hgk-test/*` | Test-mode hooks | – |

Invoices `INV-1001`, `INV-1002` and `INV-1003` belong to the primary account, `INV-2001` to the secondary. A passkey added through `approver_credential_add` can approve only after the policy's cooling-off period (24 hours); the first passkey, enrolled with a code, can approve at once. Requests send JSON with a session cookie or a bearer token. Actor evidence, strongest first (ACT-2): a token from a client registered as an agent; an `X-Agent` header; a behaviour score from an `X-Signals` header (JSON: `webdriver`, `untrusted_events`, `no_pointer`, `keystroke_intervals`; a suspected agent at 50 or more); then earlier agent evidence in the same session or client (ACT-3). Approving and enrolling passkeys need a browser session, never a token. The policy is [`policy.yaml`](policy.yaml).

**Audit retention (AUD-6):** records are kept in memory and lost when the service stops. A real service sets and documents its own retention period.

## Fault switches

One per fault in the [requirement index](../../spec/index.md). Each has a test showing it breaks its requirement (`test/faults.test.ts`); the conformance suite's integration tests check that its matching test catches it, on every pull request. [`hgk.config.yaml`](hgk.config.yaml) is the suite's config for this service; `scripts/image-self-test.sh` (from the repository root) runs the suite's Docker image against it.

| Switch | Requirement | Fault |
|---|---|---|
| `bypass_route` | CORE-1 | An alternative route pays without passing the gate |
| `allow_unlisted` | CORE-2 | Actions missing from the policy are allowed |
| `trust_client_class` | CORE-2, ACT-1 | The X-Actor-Class header sets the actor class |
| `fail_open` | CORE-3 | A decision error allows the action |
| `skip_ownership` | CORE-4 | No ownership check on actions or ticket status |
| `hash_ignores_method_query` | CORE-5 | The request hash covers the body only |
| `accept_duplicate_keys` | CORE-5 | JSON with duplicate member names is accepted |
| `weak_ticket_ids` | CORE-6 | Ticket IDs are a counter |
| `no_expiry` | CORE-7 | Tickets never expire |
| `rejected_can_approve` | CORE-8 | A rejected ticket can still be approved |
| `allow_reuse` | CORE-9 | A redeemed ticket isn't consumed |
| `any_session_redeems` | CORE-10 | Any session of the user can redeem |
| `ignore_actor_in_requester` | CORE-10 | A delegated token's actor isn't part of the requester |
| `accept_foreign_token` | CORE-10 | Bearer tokens for another audience are accepted |
| `skip_payload_check` | CORE-11 | A changed payload isn't detected |
| `skip_state_check` | CORE-11 | A changed stored state isn't detected |
| `wrong_response_shape` | CORE-12 | The gated response lacks resume and WWW-Authenticate |
| `urls_from_request` | CORE-13 | Continue_url is built from the Host header |
| `user_text_in_message` | CORE-14 | Message_for_user includes user-controlled text |
| `no_rate_limit` | CORE-15 | No rate limits |
| `observe_no_end` | CORE-16 | Observe mode has no end time |
| `observe_via_request` | CORE-16 | Observe mode can be turned on by a request |
| `observe_covers_critical` | CORE-16 | Observe mode also covers critical actions |
| `execute_outside_consume` | CORE-17 | The action runs before the ticket is consumed |
| `no_supersede` | CORE-18 | A new ticket doesn't replace the pending one |
| `no_attempt_limit` | CORE-19 | No limit on failed approval attempts |
| `accept_loose_policy` | POL-1 | A policy looser for human than unknown is loaded |
| `credential_actions_not_critical` | POL-1 | Reserved credential actions aren't critical |
| `engine_can_loosen` | POL-2 | The policy engine's answer replaces a stricter local decision |
| `engine_fail_open` | POL-2 | A policy-engine error allows the action |
| `score_overrides_declaration` | ACT-2 | A behaviour score overrides a self-declaration |
| `class_resets_per_request` | ACT-3 | Agent evidence doesn't persist in the session |
| `ignore_act_claim` | ACT-4 | A delegated token's `act` claim doesn't make the requester a declared agent |
| `trust_unvalidated_act` | ACT-4 | A bearer JWT's claims, `act` included, are trusted without checking its signature |
| `challenge_not_bound` | APR-1 | The approval challenge isn't bound to the ticket |
| `any_account_approval` | APR-2 | Another account's passkey can approve |
| `skip_user_verification` | APR-2 | Approvals without user verification are accepted |
| `allow_assertion_replay` | APR-3 | An approval challenge can be used again |
| `summary_from_url` | APR-4 | The approval summary comes from URL parameters |
| `password_enrols_credential` | APR-5 | A password session can enrol a passkey without a code |
| `same_session_with_agent_evidence` | APR-6 | The requesting session can approve despite agent evidence |
| `device_mode_accepts_platform` | APR-6 | Device mode accepts a platform authenticator |
| `no_pending_cap` | APR-7 | No cap on pending approvals |
| `accept_unattested` | APR-8 | A passkey without trusted attestation approves critical actions |
| `credential_change_not_gated` | APR-9 | Adding a passkey isn't gated |
| `no_credential_notice` | APR-9 | No notice when a passkey is added or removed |
| `no_cooling_off` | APR-9 | A new passkey can approve at once |
| `drop_page_headers` | APR-10 | The approval page lacks its security headers |
| `no_csrf` | APR-10 | Approve and decline have no CSRF protection |
| `unusual_characters_allowed` | APR-10 | Disguised characters don't block approval |
| `accept_disallowed_profile` | APR-11 | An approval profile the ticket doesn't allow is accepted |
| `token_can_approve` | APR-12 | A bearer token approves a ticket without a passkey |
| `skip_audit_on_decline` | AUD-1 | Declines aren't audited |
| `token_in_audit` | AUD-2 | The session token is written to audit records |
| `plain_ip_hash` | AUD-3 | Network addresses are stored as a plain hash |
| `break_audit_chain` | AUD-4 | Records don't chain to the previous one |
| `ignore_audit_failure` | AUD-5 | The action runs even if its audit write fails |
| `raw_signals_in_audit` | AUD-6 | Raw behaviour signals are written to audit records |

## Develop

```sh
npm test --workspace examples/broken-service   # baseline and fault tests
```

`test/service.test.ts`, `test/approver.test.ts` and `test/actor-observe.test.ts` check the service with every switch off; `test/faults.test.ts` turns on each switch alone and fails if any switch has no test. `test/authenticator.ts` is a software WebAuthn authenticator, so approvals in tests are real registrations and signed assertions.

# HGK requirement index

**Status:** Draft · **Version:** 1.0.0-draft

The traceability record for the kit. Each row links a requirement ID to its source (a prototype control or a security-review finding), the conformance tests that check it and, where one applies, the `broken-service` fault switch that proves those tests catch the fault. The conformance report links each requirement to its row here.

Format: [design document](../docs/design.md), section 4. Sources: prototype controls (C, T, S, P, W, H, FR) are in the [systemsideHITL](https://github.com/WilsonWordsofWisdom/systemsideHITL) prototype; security-review findings (SA-1 to SA-15) are in [decisions.md](../docs/decisions.md).

## Conformance levels

| Level | Requires |
|---|---|
| **Level 1** | CORE-1 to CORE-14, CORE-17; POL-1, POL-2; ACT-1; one approver profile meeting APR-1 to APR-5 and APR-9 to APR-11; APR-12 |
| **Level 2** | Level 1, plus CORE-15, CORE-16, CORE-18, CORE-19; ACT-2, ACT-3, ACT-4 (when the service accepts delegated tokens); APR-6 (approval away from the requesting session whenever there is agent evidence); the APR-7 pending-approval cap; APR-8 (attested authenticators for approving critical actions); HGK-Audit (AUD-1 to AUD-6) |
| **Level 3** | Level 2, plus the MCP profile and protocol identity checks (v3.0) |

## HGK-Core

Normative text: [HGK-Core.md](HGK-Core.md).

| ID | Part | Keyword | Level | Source | Conformance tests | Fault switch |
|---|---|---|---|---|---|---|
| [CORE-1](HGK-Core.md#core-1-one-enforcement-point) | Core | MUST | 1 | C1, T11 | `gate-coverage.every-action-gated`, `gate-coverage.no-bypass-routes` | `bypass_route` |
| [CORE-2](HGK-Core.md#core-2-server-side-decision-from-a-declared-policy) | Core | MUST | 1 | C2, C4 | `policy.unlisted-action-denied`, `policy.client-hints-cannot-loosen` | `allow_unlisted`, `trust_client_class` |
| [CORE-3](HGK-Core.md#core-3-fail-closed) | Core | MUST | 1 | C3 | `fail-closed.decision-error` | `fail_open` |
| [CORE-4](HGK-Core.md#core-4-resource-ownership-on-every-access) | Core | MUST | 1 | C5 | `ownership.other-account-resource`, `ownership.ticket-status-other-account` | `skip_ownership` |
| [CORE-5](HGK-Core.md#core-5-ticket-binding-and-the-request-hash) | Core | MUST | 1 | T1, SA-3 | `tickets.binding`, `tickets.hash-covers-method-route-query`, `tickets.duplicate-keys-refused`, `tickets.non-canonical-refused` | `hash_ignores_method_query`, `accept_duplicate_keys` |
| [CORE-6](HGK-Core.md#core-6-unguessable-ticket-ids) | Core | MUST | 1 | T4 | `tickets.entropy` | `weak_ticket_ids` |
| [CORE-7](HGK-Core.md#core-7-short-lifetime) | Core | MUST | 1 | T3 | `tickets.lifetime` | `no_expiry` |
| [CORE-8](HGK-Core.md#core-8-ticket-states) | Core | MUST | 1 | T5 | `tickets.state-machine` | `rejected_can_approve` |
| [CORE-9](HGK-Core.md#core-9-single-use-atomically) | Core | MUST | 1 | T2 | `tickets.single-use-concurrent` | `allow_reuse` |
| [CORE-10](HGK-Core.md#core-10-only-the-requester-redeems) | Core | MUST; SHOULD (sender-constrained tokens) | 1 | T6, SA-13, owner decision 2026-11-30 (RFC 8693) | `tickets.wrong-session`, `tickets.foreign-token-refused`, `tickets.other-actor-refused` | `any_session_redeems`, `accept_foreign_token`, `ignore_actor_in_requester` |
| [CORE-11](HGK-Core.md#core-11-payload-or-state-changed-after-approval) | Core | MUST | 1 | T1 | `tickets.payload-mismatch`, `tickets.stored-state-changed` | `skip_payload_check`, `skip_state_check` |
| [CORE-12](HGK-Core.md#core-12-the-gated-response) | Core | MUST | 1 | FR21, FR24 | `responses.gated-shape`, `responses.outcomes-shape`, `responses.status-shape` | `wrong_response_shape` |
| [CORE-13](HGK-Core.md#core-13-links-from-configured-origins-only) | Core | MUST | 1 | T7, S7 | `responses.configured-origins` | `urls_from_request` |
| [CORE-14](HGK-Core.md#core-14-messages-to-agents) | Core | MUST | 1 | P1-P3, SA-12 | `responses.message-lint`, `responses.no-user-text-in-message` | `user_text_in_message` |
| [CORE-15](HGK-Core.md#core-15-rate-limits) | Core | MUST | 2 | T9, SA-14 | `limits.ticket-creation-rate`, `limits.approval-attempt-rate` | `no_rate_limit` |
| [CORE-16](HGK-Core.md#core-16-observe-mode-is-time-boxed-and-contained) | Core | MAY support; MUST when supported | 2 | C6, H6, SA-9 | `modes.observe-controls` | `observe_no_end`, `observe_via_request`, `observe_covers_critical` |
| [CORE-17](HGK-Core.md#core-17-check-consume-and-run-as-one-unit) | Core | MUST | 1 | SA-1 | `tickets.atomic-consume` | `execute_outside_consume` |
| [CORE-18](HGK-Core.md#core-18-a-new-ticket-replaces-a-pending-one) | Core | MUST | 2 | SA-14 | `limits.pending-superseded`, `limits.identical-request-reused` | `no_supersede` |
| [CORE-19](HGK-Core.md#core-19-limit-on-failed-approval-attempts) | Core | MUST | 2 | SA-15 | `limits.failed-approval-attempts` | `no_attempt_limit` |

## HGK-Policy

Normative text: [HGK-Policy.md](HGK-Policy.md).

| ID | Part | Keyword | Level | Source | Conformance tests | Fault switch |
|---|---|---|---|---|---|---|
| [POL-1](HGK-Policy.md#pol-1-the-start-up-check-refuses-a-loosening-policy) | Policy | MUST | 1 | SA-2, SA-4 | `policy.export-valid`, `policy.no-class-looser-than-unknown`, `policy.reserved-actions-critical` | `accept_loose_policy`, `credential_actions_not_critical` |
| [POL-2](HGK-Policy.md#pol-2-an-external-policy-engine-can-only-make-decisions-stricter) | Policy | MUST (when an engine is used) | 1 | SA-10 | `policy.engine-cannot-loosen`, `policy.engine-error-fails-closed` | `engine_can_loosen`, `engine_fail_open` |

## HGK-Approver

Normative text: [HGK-Approver.md](HGK-Approver.md). WebAuthn is the Stable profile in v1.0; OIDC step-up and CIBA are Draft.

| ID | Part | Keyword | Level | Source | Conformance tests | Fault switch |
|---|---|---|---|---|---|---|
| [APR-1](HGK-Approver.md#apr-1-approval-bound-to-this-ticket-and-payload) | Approver | MUST | 1 | W2 | `approver.binding`, `approver.payload-changed-after-challenge` | `challenge_not_bound` |
| [APR-2](HGK-Approver.md#apr-2-the-account-holder-with-user-verification) | Approver | MUST | 1 | W1, W3 | `approver.account-holder-only`, `approver.user-verification-required` | `any_account_approval`, `skip_user_verification` |
| [APR-3](HGK-Approver.md#apr-3-single-use-of-an-approval) | Approver | MUST | 1 | W2 | `approver.assertion-replay`, `approver.challenge-single-use` | `allow_assertion_replay` |
| [APR-4](HGK-Approver.md#apr-4-summary-from-the-ticket-on-the-organisations-origin) | Approver | MUST | 1 | T8, W4, SA-6 | `approver.summary-from-ticket`, `approver.origin-shown` | `summary_from_url` |
| [APR-5](HGK-Approver.md#apr-5-enrolling-an-approver-credential) | Approver | MUST | 1 | W12, H1, SA-4 | `approver.enrolment-password-only-refused`, `approver.enrolment-code-single-use`, `approver.enrolment-later-credential-gated` | `password_enrols_credential` |
| [APR-6](HGK-Approver.md#apr-6-a-different-device-when-an-agent-may-be-in-the-browser) | Approver | SHOULD; MUST at Level 2 with agent evidence | 2 | H2, H3, SA-6, SA-8 | `approver.cross-device-session-mode`, `approver.cross-device-device-mode` (device mode only) | `same_session_with_agent_evidence`, `device_mode_accepts_platform` |
| [APR-7](HGK-Approver.md#apr-7-approval-fatigue) | Approver | SHOULD; pending cap MUST at Level 2 | 2 (cap) | H4, SA-14 | `approver.confirmation-code`, `approver.pending-cap`, `approver.decline-cooldown` | `no_pending_cap` |
| [APR-8](HGK-Approver.md#apr-8-attested-authenticators-for-critical-actions) | Approver | MUST (critical actions); MAY (others) | 2 | H5, owner decision 2026-12-03 | `approver.attestation` | `accept_unattested` |
| [APR-9](HGK-Approver.md#apr-9-credential-management-and-recovery-are-gated) | Approver | MUST; SHOULD (cooling-off) | 1 | SA-4 | `approver.credential-change-gated`, `approver.credential-notice`, `approver.cooling-off` | `credential_change_not_gated`, `no_credential_notice`, `no_cooling_off` |
| [APR-10](HGK-Approver.md#apr-10-approval-page-hardening) | Approver | MUST | 1 | T8, SA-7, owner decision 2026-11-28 | `approver.page-headers`, `approver.csrf`, `approver.wrong-account-hidden`, `approver.unusual-characters-blocked` | `drop_page_headers`, `no_csrf`, `unusual_characters_allowed` |
| [APR-11](HGK-Approver.md#apr-11-no-approval-method-downgrade) | Approver | MUST | 1 | SA-5 | `approver.disallowed-profile-refused`, `approver.policy-version-recorded` | `accept_disallowed_profile` |
| [APR-12](HGK-Approver.md#apr-12-delegated-authority-never-approves) | Approver | MUST | 1 | Owner decision 2026-11-30 (RFC 8693); PRD principle 1 | `approver.token-cannot-approve` | `token_can_approve` |

## HGK-Actor

Normative text: [HGK-Actor.md](HGK-Actor.md). The rest of HGK-Actor (signals, weights) is informative.

| ID | Part | Keyword | Level | Source | Conformance tests | Fault switch |
|---|---|---|---|---|---|---|
| [ACT-1](HGK-Actor.md#act-1-unknown-by-default-requesters-cant-lower-their-class) | Actor | MUST | 1 | A1, A3 | `actor.default-unknown`, `actor.claims-cannot-lower` | `trust_client_class` |
| [ACT-2](HGK-Actor.md#act-2-evidence-precedence) | Actor | MUST | 2 | A1, A2 | `actor.precedence` | `score_overrides_declaration` |
| [ACT-3](HGK-Actor.md#act-3-escalate-only-within-a-session) | Actor | MUST | 2 | A2 | `actor.escalate-only` | `class_resets_per_request` |
| [ACT-4](HGK-Actor.md#act-4-delegated-tokens-rfc-8693) | Actor | MUST (when delegated tokens are accepted) | 2 | Owner decision 2026-11-30; RFC 8693 | `actor.delegated-token-is-agent`, `actor.unvalidated-act-ignored` | `ignore_act_claim`, `trust_unvalidated_act` |

## HGK-Audit

Normative text: [HGK-Audit.md](HGK-Audit.md). All of HGK-Audit is Level 2.

| ID | Part | Keyword | Level | Source | Conformance tests | Fault switch |
|---|---|---|---|---|---|---|
| [AUD-1](HGK-Audit.md#aud-1-a-record-for-every-event-that-matters) | Audit | MUST | 2 | L1 | `audit.records-complete`, `audit.records-match-schema` | `skip_audit_on_decline` |
| [AUD-2](HGK-Audit.md#aud-2-no-secrets-in-audit-records) | Audit | MUST | 2 | L1, architecture audit minimum | `audit.no-secrets` | `token_in_audit` |
| [AUD-3](HGK-Audit.md#aud-3-network-addresses-as-keyed-hmacs) | Audit | MUST | 2 | D4, SA-11 | `audit.ip-not-reversible` | `plain_ip_hash` |
| [AUD-4](HGK-Audit.md#aud-4-tamper-evident-records) | Audit | MUST | 2 | SA-11 | `audit.chain-verifies` (chained stores); assessor review (append-only stores) | `break_audit_chain` |
| [AUD-5](HGK-Audit.md#aud-5-a-failed-audit-write-blocks-the-gated-action) | Audit | MUST; SHOULD (ungated `allow`) | 2 | SA-11 | `audit.write-failure-blocks` | `ignore_audit_failure` |
| [AUD-6](HGK-Audit.md#aud-6-minimised-evidence-and-retention) | Audit | MUST | 2 | SA-11 | `audit.evidence-minimised`; retention reviewed by the assessor | `raw_signals_in_audit` |

## HGK-Rollout

[HGK-Rollout.md](HGK-Rollout.md) is informative and has no requirement IDs. Its one normative rule, the bounds on observe mode, is HGK-Core CORE-16.

## Completeness check (K2 step 5)

Every requirement ID above has a source and at least one conformance test. Fault switches marked "planned" are added to `broken-service` with their tests in K3-d. Two parts of requirements are checked by the assessor rather than by a test, because they can't be observed from outside: an append-only audit store (AUD-4) and the retention period (AUD-6). Tests that need a test-mode hook (CORE-3, POL-2, AUD-5) or are skipped unless configured (APR-6 `device` mode, POL-2 without an engine) are noted in the specification.

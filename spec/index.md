# HGK requirement index

**Status:** Draft · **Version:** 0.1.0-draft

The traceability record for the kit. Each row links a requirement ID to its source (a prototype control or a security-review finding), the conformance tests that check it and, where one applies, the `broken-service` fault switch that proves those tests catch the fault. The conformance report links each requirement to its row here.

Format: [design document](../docs/design.md), section 4. Sources: prototype controls (C, T, S, P, W, H, FR) are in the [systemsideHITL](https://github.com/WilsonWordsofWisdom/systemsideHITL) prototype; security-review findings (SA-1 to SA-15) are in [decisions.md](../docs/decisions.md).

## Conformance levels

| Level | Requires |
|---|---|
| **Level 1** | CORE-1 to CORE-14, CORE-17; POL-1, POL-2; one approver profile meeting APR-1 to APR-5 and APR-9 to APR-11 |
| **Level 2** | Level 1, plus CORE-15, CORE-16, CORE-18, CORE-19; APR-6 (a different device whenever there is agent evidence); the APR-7 pending-approval cap; HGK-Audit |
| **Level 3** | Level 2, plus the MCP profile and protocol identity checks (v0.3) |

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
| [CORE-10](HGK-Core.md#core-10-only-the-requester-redeems) | Core | MUST; SHOULD (sender-constrained tokens) | 1 | T6, SA-13 | `tickets.wrong-session`, `tickets.foreign-token-refused` | `any_session_redeems`, `accept_foreign_token` |
| [CORE-11](HGK-Core.md#core-11-payload-or-state-changed-after-approval) | Core | MUST | 1 | T1 | `tickets.payload-mismatch`, `tickets.stored-state-changed` | `skip_payload_check`, `skip_state_check` |
| [CORE-12](HGK-Core.md#core-12-the-gated-response) | Core | MUST | 1 | FR21, FR24 | `responses.gated-shape`, `responses.outcomes-shape` | `wrong_response_shape` |
| [CORE-13](HGK-Core.md#core-13-links-from-configured-origins-only) | Core | MUST | 1 | T7, S7 | `responses.configured-origins` | `urls_from_request` |
| [CORE-14](HGK-Core.md#core-14-messages-to-agents) | Core | MUST | 1 | P1-P3, SA-12 | `responses.message-lint`, `responses.no-user-text-in-message` | `user_text_in_message` |
| [CORE-15](HGK-Core.md#core-15-rate-limits) | Core | MUST | 2 | T9, SA-14 | `limits.ticket-creation-rate`, `limits.approval-attempt-rate` | `no_rate_limit` |
| [CORE-16](HGK-Core.md#core-16-observe-mode-is-time-boxed-and-contained) | Core | MAY support; MUST when supported | 2 | C6, H6, SA-9 | `modes.observe-controls` | `observe_no_end`, `observe_via_request`, `observe_covers_critical` |
| [CORE-17](HGK-Core.md#core-17-check-consume-and-run-as-one-unit) | Core | MUST | 1 | SA-1 | `tickets.atomic-consume` | `execute_outside_consume` |
| [CORE-18](HGK-Core.md#core-18-a-new-ticket-replaces-a-pending-one) | Core | MUST | 2 | SA-14 | `limits.pending-superseded` | `no_supersede` |
| [CORE-19](HGK-Core.md#core-19-limit-on-failed-approval-attempts) | Core | MUST | 2 | SA-15 | `limits.failed-approval-attempts` | `no_attempt_limit` |

## HGK-Policy and HGK-Approver

Normative text follows in the next K2 pull request (`HGK-Policy.md`, `HGK-Approver.md`). Until then the summaries are in [architecture.md](../docs/architecture.md), section 4; tests and fault switches are added with the text.

| ID | Part | Keyword | Level | Source | Conformance tests | Fault switch |
|---|---|---|---|---|---|---|
| POL-1 | Policy | MUST | 1 | SA-2, SA-4 | Planned | `accept_loose_policy` |
| POL-2 | Policy | MUST | 1 | SA-10 | Planned | Planned |
| APR-1 | Approver | MUST | 1 | W2 | Planned | Planned |
| APR-2 | Approver | MUST | 1 | W1, W3 | Planned | `any_account_approval` |
| APR-3 | Approver | MUST | 1 | W2 | Planned | Planned |
| APR-4 | Approver | MUST | 1 | T8, W4, SA-6 | Planned | Planned |
| APR-5 | Approver | MUST | 1 | W12, H1, SA-4 | Planned | `password_enrols_credential` |
| APR-6 | Approver | SHOULD; MUST at Level 2 with agent evidence | 2 | H2, H3, SA-6, SA-8 | Planned | Planned |
| APR-7 | Approver | SHOULD; cap MUST at Level 2 | 2 (cap) | H4, SA-14 | Planned | Planned |
| APR-8 | Approver | MAY | – | H5 | Planned | – |
| APR-9 | Approver | MUST | 1 | SA-4 | Planned | Planned |
| APR-10 | Approver | MUST | 1 | T8, SA-7 | Planned | `drop_page_headers` |
| APR-11 | Approver | MUST | 1 | SA-5 | Planned | `accept_disallowed_profile` |

## HGK-Actor, HGK-Audit and HGK-Rollout

IDs are assigned with their normative text in the next K2 pull request. HGK-Audit (Level 2) carries SA-11: keyed HMAC for network addresses, tamper-evident records, and a failed audit write blocking the gated action.

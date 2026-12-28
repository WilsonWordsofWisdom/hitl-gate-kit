# HGK-Audit: the record of every decision

**Status:** Draft · **Version:** 0.1.0-draft · **Part of:** HITL Gate Kit (HGK) specification

HGK-Audit defines the audit records a gate keeps, so that every gated decision, approval and redemption can be traced afterwards without the records becoming a risk themselves. All of HGK-Audit is required at **Level 2**.

Conventions, terms and levels are as in [HGK-Core](HGK-Core.md), sections 1 to 3; every requirement is traced in the [requirement index](index.md).

## 1. The audit record

| Field | Meaning |
|---|---|
| `ts` | Time of the event (RFC 3339, UTC) |
| `event` | The event type (section 2, AUD-1); the values are listed in the [audit record schema](../schemas/audit-record.schema.json) |
| `route` | The route template or MCP tool name |
| `action` | The action's name in the policy |
| `resource` | Resource type and ID |
| `user_id` | The account's internal ID |
| `requester` | An opaque ID of the requesting session or OAuth client: never the session token or bearer token itself |
| `actor_class` | The class assigned (HGK-Actor), and which rule decided |
| `evidence` | Minimised evidence behind the class (AUD-6) |
| `decision` | `allow`, `gate` or `deny`, and whether observe mode applied |
| `policy_version` | The policy version used |
| `ticket_id` | The ticket concerned, if any |
| `outcome` | What happened: `executed`, `blocked`, `error` |
| `reason` | Why: for example `declined`, `superseded`, `payload_mismatch`, `policy`, `decision_error` |
| `ip_hmac` and `ip_key_id` | The network address as a keyed HMAC, and which key (AUD-3) |
| `prev_hash` | The previous record's hash, when records are chained (AUD-4): base64url(SHA-256(JCS(previous record))), as in HGK-Core section 6 |

## 2. Requirements

### AUD-1: A record for every event that matters

**Level 2.** The gate MUST write an audit record for each of these events:

1. every decision on a state-changing action (`allow`, `gate`, `deny`), including decisions made in observe mode;
2. every ticket change: created, superseded, approved, rejected (with its reason), expired, consumed;
3. every approval attempt, successful or refused, and every decline;
4. every redemption attempt and its result, including `ticket_invalid` reasons;
5. every `rate_limited` response;
6. observe mode being turned on or off (CORE-16);
7. an approver credential being added or removed, and recovery details being changed (APR-9);
8. the policy being loaded, with its version.

- **Rationale:** an approval that can't be traced can't be checked, disputed or investigated.
- **Source:** prototype control L1.
- **Tested by:** `audit.records-complete`, `audit.records-match-schema`.

### AUD-2: No secrets in audit records

**Level 2.** Audit records MUST NOT contain passwords, session tokens, bearer or refresh tokens, cookies, enrolment codes, approval assertions or challenges, private keys, or the `HITL-Ticket` value of a redemption other than the ticket ID.

- **Rationale:** audit stores are widely read and long kept; a secret in them outlives its purpose.
- **Source:** HGK architecture (audit minimum); prototype control L1.
- **Tested by:** `audit.no-secrets`.

### AUD-3: Network addresses as keyed HMACs

**Level 2.** A network address MUST be stored only as a keyed HMAC (for example HMAC-SHA-256), never in clear and never as a plain hash. The key MUST be kept apart from the records, MUST be rotated on a schedule the deployment sets (RECOMMENDED: at most every 90 days), and each record MUST name the key used.

- **Rationale:** there are only 2³² IPv4 addresses, so a plain hash can be reversed by trying them all. Rotation limits how long records can be linked.
- **Source:** prototype control D4; security review SA-11.
- **Tested by:** `audit.ip-not-reversible`.

### AUD-4: Tamper-evident records

**Level 2.** Audit records MUST be tamper-evident, in one of two ways:

1. **chained:** each record carries the hash of the previous record in its stream (`prev_hash`), so a changed, removed or reordered record breaks the chain. The hash MUST be computed over the previous record exactly as exported, with the JSON Canonicalization Scheme (RFC 8785), SHA-256 and base64url without padding (HGK-Core section 6, steps 5 and 6), so anyone can check the chain; or
2. **append-only store:** the records go to a store the service itself can't change or delete (write-once storage, or a log service where the service's credentials can only append).

The deployment declares which it uses in the conformance configuration.

- **Rationale:** an attacker who can edit the audit trail can hide an approval obtained by deception.
- **Source:** security review SA-11.
- **Tested by:** `audit.chain-verifies` (chained); for an append-only store, the assessor reviews the store's configuration.

### AUD-5: A failed audit write blocks the gated action

**Level 2.** If the audit record for a `gate` decision, an approval, or a redemption can't be written, the gate MUST NOT run the action or approve the ticket, and MUST respond as for an error (CORE-3). For `allow` decisions on actions that aren't gated, the record SHOULD be written before the action runs.

- **Rationale:** an action that runs without its record is exactly the action an attacker would want unrecorded.
- **Source:** security review SA-11.
- **Tested by:** `audit.write-failure-blocks`.

*Note:* black-box testing needs a test-mode hook that makes the audit sink fail; it is defined with the conformance suite (K3).

### AUD-6: Minimised evidence and retention

**Level 2.** The `evidence` field MUST hold only what explains the classification (which signals fired and their scores, the deciding rule, the weights version), not raw behaviour data such as keystroke timings or pointer traces. The deployment MUST set and document a retention period for audit records.

- **Rationale:** audit records are personal data; keeping less, for a set time, reduces the harm if they leak and supports data-protection duties.
- **Source:** security review SA-11.
- **Tested by:** `audit.evidence-minimised`; retention is checked by the assessor.

## 3. Alerts (informative)

The audit trail SHOULD feed alerts for:

- observe mode being turned on (CORE-16 requires an alert);
- a decline (HGK-Approver APR-7);
- an approver credential added or removed (APR-9 also requires a notice to the account holder);
- bursts of `rate_limited`, `too_many_attempts` or `payload_mismatch` outcomes for one account;
- an audit write failure (AUD-5).

## 4. Export for testing

In its test environment, a service exposes its audit records to the conformance suite through a test-mode audit export, off in production. The export returns records as written, so AUD-2 to AUD-4 can be checked on real records.

## 5. References

- RFC 2104 (HMAC); FIPS 180-4 (SHA-256).
- OWASP Logging Cheat Sheet.

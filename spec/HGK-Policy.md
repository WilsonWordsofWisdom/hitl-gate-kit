# HGK-Policy: which actions need approval

**Status:** Draft · **Version:** 0.1.0-draft · **Part of:** HITL Gate Kit (HGK) specification

HGK-Policy defines the policy file the gate decides from (HGK-Core CORE-2), the checks the gate runs on it at start-up, and how an external policy decision point may take part. Conventions, terms and levels are as in [HGK-Core](HGK-Core.md), sections 1 to 3; every requirement is traced in the [requirement index](index.md).

## 1. The policy file

A policy is a YAML or JSON document. Its JSON Schema is [`schemas/policy.schema.json`](../schemas/policy.schema.json), which also encodes the checks of POL-1. The gate:

- MUST load the policy at start-up and MUST NOT change it while running; a new policy needs a restart or redeployment;
- MUST refuse to start if the policy is invalid against the schema or fails a check in section 2, and MUST NOT run with part of a policy;
- MUST refuse unknown fields, so a misspelt setting can't be silently ignored.

### 1.1 Fields

| Field | Type | Meaning |
|---|---|---|
| `version` | integer ≥ 1 | Increases with every change. Each ticket records it (HGK-Approver APR-11) |
| `read_only` | list of action names | Actions that don't change state. They are allowed without approval and MUST NOT appear under `actions` |
| `actions` | map: action name → decision per actor class | For each state-changing action, the decision (`allow`, `gate` or `deny`) for each of `human`, `declared_agent`, `suspected_agent` and `unknown`. All four are required |
| `critical` | list of action names | Actions where an error gives `deny` rather than `gate` (CORE-3) and observe mode never applies (CORE-16). Each MUST have an entry under `actions` |
| `gate.ttl_seconds` | integer, 1 to 600 | Ticket lifetime (CORE-7) |
| `gate.profiles` | list of profile names | The approver profiles allowed by default: `webauthn`, `oidc`, `ciba` |
| `gate.action_profiles` | map: action name → list of profile names, optional | A per-action override of `gate.profiles` (APR-11) |
| `gate.credential_cooling_off_seconds` | integer ≥ 0 | How long a new approver credential waits before it can approve (APR-9) |
| `gate.attestation_trust_anchors` | list of `{ name, public_key_pem }`, optional | The authenticator models trusted to approve critical actions: the public key (PEM) of each model's attestation certificate (APR-8). Absent or empty means none is trusted. A conformance test anchor is never listed here (APR-8 item 4) |
| `gate.max_failed_attempts` | integer ≥ 1, default 5 | Failed approval attempts before a ticket is rejected (CORE-19). Values above 5 are not recommended and show as a warning in the conformance report |
| `gate.max_pending` | integer, 1 to 5 | Pending tickets allowed per user (APR-7) |
| `gate.decline_cooldown_seconds` | integer ≥ 0 | Pause on new tickets after a decline (APR-7) |
| `gate.cross_device` | `session` (default) or `device` | How strictly an approval must come from elsewhere when there is agent evidence (APR-6) |

Any state-changing action not listed is denied (CORE-2). Rate limits (CORE-15) and observe mode (CORE-16) are deployment configuration, not policy.

### 1.2 Reserved actions

Every policy MUST list these actions under `actions` and under `critical`, whatever the service calls them in its own code:

| Action | Covers |
|---|---|
| `approver_credential_add` | Enrolling an approver credential after the first (HGK-Approver APR-5, APR-9) |
| `approver_credential_remove` | Removing an approver credential |
| `recovery_change` | Changing recovery details (recovery email or phone, recovery codes) |

### 1.3 Example

```yaml
version: 7

read_only: [list_invoices, get_invoice, get_approval_status]

actions:
  create_draft:               { human: allow, declared_agent: allow, suspected_agent: allow, unknown: allow }
  pay_invoice:                { human: gate,  declared_agent: gate,  suspected_agent: gate,  unknown: gate }
  delete_payee:               { human: gate,  declared_agent: gate,  suspected_agent: deny,  unknown: gate }
  approver_credential_add:    { human: gate,  declared_agent: deny,  suspected_agent: deny,  unknown: gate }
  approver_credential_remove: { human: gate,  declared_agent: deny,  suspected_agent: deny,  unknown: gate }
  recovery_change:            { human: gate,  declared_agent: deny,  suspected_agent: deny,  unknown: gate }

critical: [pay_invoice, approver_credential_add, approver_credential_remove, recovery_change]

gate:
  ttl_seconds: 600
  profiles: [webauthn]
  credential_cooling_off_seconds: 86400
  max_failed_attempts: 5
  max_pending: 3
  decline_cooldown_seconds: 120
  cross_device: session
```

## 2. Requirements

### POL-1: The start-up check refuses a loosening policy

**Level 1.** At start-up the gate MUST refuse a policy in which:

1. for any action under `actions`, the decision for `human`, `declared_agent` or `suspected_agent` is looser than the decision for `unknown`, where strictness is `deny` > `gate` > `allow`; or
2. a reserved action (section 1.2) is missing from `actions` or `critical`, or any actor class has `allow` for it.

- **Rationale:** actor classes come from evidence an agent may forge (a self-declaration, a missing signal), so a class can make a decision stricter but never looser. Level 1 must be safe when every requester is `unknown`. Credential and recovery changes left open would let an agent add its own approver.
- **Source:** security review SA-2, SA-4.
- **Tested by:** `policy.export-valid`, `policy.no-class-looser-than-unknown`, `policy.reserved-actions-critical`.

*Note:* the suite checks the policy the service exports through its test-mode policy export. That the service refuses to start with a bad policy is checked against `broken-service` only.

### POL-2: An external policy engine can only make decisions stricter

**Level 1** (applies when an external policy decision point is used). Where the gate also asks an external policy decision point (an AuthZEN service, OPA, Cedar):

1. the decision used MUST be the stricter of the local policy's decision and the engine's answer;
2. calls to the engine MUST be authenticated, and its answers MUST come over a channel that protects their integrity (TLS);
3. if the engine errors, times out or gives an answer the gate can't read, the gate MUST fail closed (CORE-3);
4. the engine MUST NOT approve tickets or change their state: tickets and approvals stay in the gate.

- **Rationale:** an engine that can loosen a decision, or that fails open, becomes a way around the policy and its start-up checks.
- **Source:** security review SA-10.
- **Tested by:** `policy.engine-cannot-loosen`, `policy.engine-error-fails-closed`.

*Note:* black-box testing needs a test-mode engine stub; it is defined with the conformance suite (K3). Services with no external engine skip these tests.

## 3. Mapping to OpenID AuthZEN (informative)

A gate that uses an AuthZEN Access Evaluation API maps its decision request like this:

| AuthZEN | HGK |
|---|---|
| `subject` | `{ "type": "user", "id": <user id>, "properties": { "actor_class": <class> } }` |
| `action` | `{ "name": <action name> }` |
| `resource` | `{ "type": <resource type>, "id": <resource id> }` |
| `context` | `{ "route": <route template>, "evidence": <actor evidence summary> }` |

AuthZEN's `decision` is true or false. The gate reads `false` as `deny`, and `true` as `allow` unless the response `context` carries `"hgk_decision": "gate"`, which it reads as `gate`. The result is then combined with the local decision under POL-2.

## 4. Agent tokens scoped with authorization details (informative)

An agent's access token may carry `authorization_details` (RFC 9396) narrowing what it may do, for example payments to one payee up to an amount. A service MAY use them as one more input to the decision, under the same rule as an external policy engine (POL-2): they can only make a decision stricter.

- An action outside the token's `authorization_details` SHOULD be denied.
- An action inside them is still decided by the policy: a `gate` decision still needs the person's approval. Authorization details describe what the agent may *ask for*, never what the person has approved (HGK-Approver APR-12).
- They are read only from a validated token (HGK-Core CORE-10; HGK-Actor ACT-4 for delegated tokens).

## 5. References

- OpenID AuthZEN Authorization API 1.0.
- RFC 9396: OAuth 2.0 Rich Authorization Requests.
- YAML 1.2; JSON Schema 2020-12.

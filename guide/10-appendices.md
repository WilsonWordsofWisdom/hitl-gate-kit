# 10. Appendices

**Status:** Draft · **Version:** 1.0.0

- Appendix A is a checklist of every requirement, for the owner or assessor who has to show what was met.
- Appendix B explains the terms and abbreviations used in the guide.
- Appendix C summarises what the prototype has shown, and what it has not.

## Appendix A: Requirement checklist

Copy this table into your own records and fill in the last two columns. There is one row for every requirement in the specification, in the order of the [requirement index](../spec/index.md): 43 in all. The index is the source of truth. If this table and the index ever differ, follow the index.

How to use it:

- **Level** is the lowest conformance level at which the requirement applies. Levels are cumulative, so a Level 2 claim includes every Level 1 row. A level of "2 (cap)" means that only the cap in that requirement is required at Level 2.
- **Keyword** shows how firm the rule is. MUST is a rule, SHOULD is a recommendation, and MAY is a choice. Some rows combine them, for example "SHOULD; MUST at Level 2 with agent evidence".
- **Checked by** names the conformance tests that check the requirement. "Assessor" means that a person has to look at your service, because the tests can't see it.
- **Met?** Write yes, no, or n/a (not applicable, with the reason in the note). A test that was skipped is not a yes.
- **Evidence or note** is the place for the report line, the document or the name of the person who checked.

Before you claim a level, every row at that level and below must be yes, or n/a for a feature your service doesn't offer ([chapter 7](07-testing.md), step 4).

| ID | Requirement | Keyword | Level | Checked by | Met? | Evidence or note |
|---|---|---|---|---|---|---|
| [CORE-1](../spec/HGK-Core.md#core-1-one-enforcement-point) | One enforcement point | MUST | 1 | `gate-coverage.every-action-gated`, `gate-coverage.no-bypass-routes` | | |
| [CORE-2](../spec/HGK-Core.md#core-2-server-side-decision-from-a-declared-policy) | Server-side decision from a declared policy | MUST | 1 | `policy.unlisted-action-denied`, `policy.client-hints-cannot-loosen` | | |
| [CORE-3](../spec/HGK-Core.md#core-3-fail-closed) | Fail closed | MUST | 1 | `fail-closed.decision-error` | | |
| [CORE-4](../spec/HGK-Core.md#core-4-resource-ownership-on-every-access) | Resource ownership on every access | MUST | 1 | `ownership.other-account-resource`, `ownership.ticket-status-other-account` | | |
| [CORE-5](../spec/HGK-Core.md#core-5-ticket-binding-and-the-request-hash) | Ticket binding and the request hash | MUST | 1 | `tickets.binding`, `tickets.hash-covers-method-route-query`, `tickets.duplicate-keys-refused`, `tickets.non-canonical-refused` | | |
| [CORE-6](../spec/HGK-Core.md#core-6-unguessable-ticket-ids) | Unguessable ticket IDs | MUST | 1 | `tickets.entropy` | | |
| [CORE-7](../spec/HGK-Core.md#core-7-short-lifetime) | Short lifetime | MUST | 1 | `tickets.lifetime` | | |
| [CORE-8](../spec/HGK-Core.md#core-8-ticket-states) | Ticket states | MUST | 1 | `tickets.state-machine` | | |
| [CORE-9](../spec/HGK-Core.md#core-9-single-use-atomically) | Single use, atomically | MUST | 1 | `tickets.single-use-concurrent` | | |
| [CORE-10](../spec/HGK-Core.md#core-10-only-the-requester-redeems) | Only the requester redeems | MUST; SHOULD (sender-constrained tokens) | 1 | `tickets.wrong-session`, `tickets.foreign-token-refused`, `tickets.other-actor-refused` | | |
| [CORE-11](../spec/HGK-Core.md#core-11-payload-or-state-changed-after-approval) | Payload or state changed after approval | MUST | 1 | `tickets.payload-mismatch`, `tickets.stored-state-changed` | | |
| [CORE-12](../spec/HGK-Core.md#core-12-the-gated-response) | The gated response | MUST | 1 | `responses.gated-shape`, `responses.outcomes-shape`, `responses.status-shape` | | |
| [CORE-13](../spec/HGK-Core.md#core-13-links-from-configured-origins-only) | Links from configured origins only | MUST | 1 | `responses.configured-origins` | | |
| [CORE-14](../spec/HGK-Core.md#core-14-messages-to-agents) | Messages to agents | MUST | 1 | `responses.message-lint`, `responses.no-user-text-in-message` | | |
| [CORE-15](../spec/HGK-Core.md#core-15-rate-limits) | Rate limits | MUST | 2 | `limits.ticket-creation-rate`, `limits.approval-attempt-rate` | | |
| [CORE-16](../spec/HGK-Core.md#core-16-observe-mode-is-time-boxed-and-contained) | Observe mode is time-boxed and contained | MAY support; MUST when supported | 2 | `modes.observe-controls` | | |
| [CORE-17](../spec/HGK-Core.md#core-17-check-consume-and-run-as-one-unit) | Check, consume and run as one unit | MUST | 1 | `tickets.atomic-consume` | | |
| [CORE-18](../spec/HGK-Core.md#core-18-a-new-ticket-replaces-a-pending-one) | A new ticket replaces a pending one | MUST | 2 | `limits.pending-superseded`, `limits.identical-request-reused` | | |
| [CORE-19](../spec/HGK-Core.md#core-19-limit-on-failed-approval-attempts) | Limit on failed approval attempts | MUST | 2 | `limits.failed-approval-attempts` | | |
| [POL-1](../spec/HGK-Policy.md#pol-1-the-start-up-check-refuses-a-loosening-policy) | The start-up check refuses a loosening policy | MUST | 1 | `policy.export-valid`, `policy.no-class-looser-than-unknown`, `policy.reserved-actions-critical` | | |
| [POL-2](../spec/HGK-Policy.md#pol-2-an-external-policy-engine-can-only-make-decisions-stricter) | An external policy engine can only make decisions stricter | MUST (when an engine is used) | 1 | `policy.engine-cannot-loosen`, `policy.engine-error-fails-closed` | | |
| [APR-1](../spec/HGK-Approver.md#apr-1-approval-bound-to-this-ticket-and-payload) | Approval bound to this ticket and payload | MUST | 1 | `approver.binding`, `approver.payload-changed-after-challenge` | | |
| [APR-2](../spec/HGK-Approver.md#apr-2-the-account-holder-with-user-verification) | The account holder, with user verification | MUST | 1 | `approver.account-holder-only`, `approver.user-verification-required` | | |
| [APR-3](../spec/HGK-Approver.md#apr-3-single-use-of-an-approval) | Single use of an approval | MUST | 1 | `approver.assertion-replay`, `approver.challenge-single-use` | | |
| [APR-4](../spec/HGK-Approver.md#apr-4-summary-from-the-ticket-on-the-organisations-origin) | Summary from the ticket, on the organisation's origin | MUST | 1 | `approver.summary-from-ticket`, `approver.origin-shown` | | |
| [APR-5](../spec/HGK-Approver.md#apr-5-enrolling-an-approver-credential) | Enrolling an approver credential | MUST | 1 | `approver.enrolment-password-only-refused`, `approver.enrolment-code-single-use`, `approver.enrolment-later-credential-gated` | | |
| [APR-6](../spec/HGK-Approver.md#apr-6-a-different-device-when-an-agent-may-be-in-the-browser) | A different device when an agent may be in the browser | SHOULD; MUST at Level 2 with agent evidence | 2 | `approver.cross-device-session-mode`, `approver.cross-device-device-mode` (device mode only) | | |
| [APR-7](../spec/HGK-Approver.md#apr-7-approval-fatigue) | Approval fatigue | SHOULD; pending cap MUST at Level 2 | 2 (cap) | `approver.confirmation-code`, `approver.pending-cap`, `approver.decline-cooldown` | | |
| [APR-8](../spec/HGK-Approver.md#apr-8-attested-authenticators-for-critical-actions) | Attested authenticators for critical actions | MUST (critical actions); MAY (others) | 2 | `approver.attestation` | | |
| [APR-9](../spec/HGK-Approver.md#apr-9-credential-management-and-recovery-are-gated) | Credential management and recovery are gated | MUST; SHOULD (cooling-off) | 1 | `approver.credential-change-gated`, `approver.credential-notice`, `approver.cooling-off` | | |
| [APR-10](../spec/HGK-Approver.md#apr-10-approval-page-hardening) | Approval page hardening | MUST | 1 | `approver.page-headers`, `approver.csrf`, `approver.wrong-account-hidden`, `approver.unusual-characters-blocked` | | |
| [APR-11](../spec/HGK-Approver.md#apr-11-no-approval-method-downgrade) | No approval-method downgrade | MUST | 1 | `approver.disallowed-profile-refused`, `approver.policy-version-recorded` | | |
| [APR-12](../spec/HGK-Approver.md#apr-12-delegated-authority-never-approves) | Delegated authority never approves | MUST | 1 | `approver.token-cannot-approve` | | |
| [ACT-1](../spec/HGK-Actor.md#act-1-unknown-by-default-requesters-cant-lower-their-class) | Unknown by default; requesters can't lower their class | MUST | 1 | `actor.default-unknown`, `actor.claims-cannot-lower` | | |
| [ACT-2](../spec/HGK-Actor.md#act-2-evidence-precedence) | Evidence precedence | MUST | 2 | `actor.precedence` | | |
| [ACT-3](../spec/HGK-Actor.md#act-3-escalate-only-within-a-session) | Escalate only within a session | MUST | 2 | `actor.escalate-only` | | |
| [ACT-4](../spec/HGK-Actor.md#act-4-delegated-tokens-rfc-8693) | Delegated tokens (RFC 8693) | MUST (when delegated tokens are accepted) | 2 | `actor.delegated-token-is-agent`, `actor.unvalidated-act-ignored` | | |
| [AUD-1](../spec/HGK-Audit.md#aud-1-a-record-for-every-event-that-matters) | A record for every event that matters | MUST | 2 | `audit.records-complete`, `audit.records-match-schema` | | |
| [AUD-2](../spec/HGK-Audit.md#aud-2-no-secrets-in-audit-records) | No secrets in audit records | MUST | 2 | `audit.no-secrets` | | |
| [AUD-3](../spec/HGK-Audit.md#aud-3-network-addresses-as-keyed-hmacs) | Network addresses as keyed HMACs | MUST | 2 | `audit.ip-not-reversible` | | |
| [AUD-4](../spec/HGK-Audit.md#aud-4-tamper-evident-records) | Tamper-evident records | MUST | 2 | `audit.chain-verifies` (chained stores); assessor review (append-only stores) | | |
| [AUD-5](../spec/HGK-Audit.md#aud-5-a-failed-audit-write-blocks-the-gated-action) | A failed audit write blocks the gated action | MUST; SHOULD (ungated `allow`) | 2 | `audit.write-failure-blocks` | | |
| [AUD-6](../spec/HGK-Audit.md#aud-6-minimised-evidence-and-retention) | Minimised evidence and retention | MUST | 2 | `audit.evidence-minimised`; retention reviewed by the assessor | | |

## Appendix B: Glossary

Terms are listed in alphabetical order. The requirement IDs point to the specification.

| Term | Meaning |
|---|---|
| **Account holder** | The person who owns the account the action runs in. Only they can approve |
| **Actor class** | How the gate classes a requester: `human`, `declared_agent`, `suspected_agent` or `unknown`. It can only make a decision stricter (HGK-Actor, ACT-1) |
| **Agent** | Software that acts for a person, usually driven by an AI model, such as a browser agent or an assistant |
| **Approval fatigue** | A person approving a request by mistake because they are worn down by too many requests. Also called push-bombing |
| **Approver profile** | A way of approving that the specification defines: WebAuthn (passkeys), OIDC step-up or CIBA |
| **Attestation** | A device's proof of what make and model it is, given when a passkey is created. It shows the device, not the person (APR-8) |
| **Attested authenticator** | A passkey device whose make and model the service can verify, from a trusted attestation |
| **Audit record** | A record of one event at the gate, such as a decision, an approval or a redemption (HGK-Audit) |
| **Authenticator** | A device or software that holds a passkey and signs approvals, such as a phone, a laptop or a security key |
| **Bearer token** | An access token that works for whoever holds it |
| **broken-service** | An example service in the kit that has a switch for each fault, so the conformance suite can show it catches every one. It is for testing the suite, not a model to copy |
| **CIBA** | Client-Initiated Backchannel Authentication: a way for a service to ask a person's device to approve something without a browser redirect |
| **Confirmation code** | A short random code shown both on the approval page and where the request was made, so the person can check they match (APR-7) |
| **Conformance level** | A claim that a service meets every requirement for that level. Levels 1, 2 and 3 are cumulative |
| **Conformance suite** | The kit's automated black-box tests, run as a Docker image against a service in a test environment |
| **Cooling-off period** | The wait before a newly added passkey can approve anything (APR-9) |
| **Critical action** | A gated action that the policy marks as critical. Stricter rules apply, including attested authenticators at Level 2 |
| **Decision** | What the gate decides for a request: `allow`, `gate` (approval needed) or `deny` |
| **Delegated token** | An access token that lets an agent act on behalf of a user, obtained through token exchange (RFC 8693). It can get an action gated, but never approve it (ACT-4, APR-12) |
| **Device mode / session mode** | The two settings for where an approval must happen when an agent may be involved. `session` refuses approval in the requesting session. `device` also needs another device or a security key (APR-6) |
| **DPoP** | Demonstrating Proof of Possession: a way to bind an access token to a key, so a stolen token is less useful. One kind of sender-constrained token |
| **Enrolment code** | A single-use code that lets a person register their first passkey (APR-5) |
| **Fallback route** | An accessible way to approve critical actions for people who can't use an attested passkey, such as a branch visit or a phone call with identity checks (APR-8) |
| **FIDO** | The FIDO Alliance, the body behind passkey standards. Its Metadata Service lists authenticator models and their certification |
| **Gate** | The one place in the service that every state-changing action passes through (CORE-1) |
| **Gated action** | An action the policy says may need approval |
| **H and G labels** | Gap references (H1 to H6, G3 and G6 to G9) from the prototype's research, kept so that each gap can be traced (chapters 2 and 9) |
| **HGK** | HITL Gate Kit: this kit |
| **HITL** | Human in the loop: a person decides before the action runs |
| **HMAC** | A keyed hash. The kit uses one to store network addresses, so they can't be reversed without the key (AUD-3) |
| **MCP** | Model Context Protocol: a way for an AI model to call tools and services |
| **OAuth** | The common standard for giving an application an access token to act for a user |
| **Observe mode** | A time-boxed rollout mode in which `gate` decisions are recorded but the action is not stopped (CORE-16) |
| **Observe window** | One period of observe mode, with its own end time at most 24 hours ahead (CORE-16, chapter 6) |
| **OIDC step-up** | OpenID Connect step-up: sending a person to their identity provider for a fresh sign-in to approve |
| **Origin** | The scheme, host and port of a website, such as `https://example.org`. A passkey works only on the origin it was created for, and the approval page shows it (APR-4) |
| **Passkey** | A sign-in credential held on a device and unlocked by a fingerprint, face or PIN. It only works on the website it was created for |
| **Pending cap** | The most pending tickets a user can have at once, at most 5 (APR-7, `gate.max_pending`) |
| **PIN** | A personal identification number, one way a device checks the person before using a passkey |
| **Policy** | The file that says, for each action and each actor class, whether to `allow`, `gate` or `deny` (HGK-Policy) |
| **Prompt injection** | Text that an AI model reads and mistakes for instructions, used to steer an agent |
| **QR code** | A square barcode. The browser shows one to connect a phone for passkey approval on another device |
| **Rate limit** | A cap on how fast requests can be made, per user and per network address (CORE-15) |
| **Redeem** | Retry the action with an approved ticket, so the action runs |
| **Request hash** | A fingerprint of the exact request that a ticket covers: method, route, query and canonical body (CORE-5) |
| **Requester** | Whoever made the request that created the ticket: a web session, or an application acting for a user |
| **RFC** | Request for Comments: a numbered document of internet standards, such as RFC 8785 |
| **Rich Authorization Requests** | An OAuth extension (RFC 9396) that describes exactly what is being authorised. The kit defines one type for the identity-provider approvers |
| **SDK** | Software development kit: a set of libraries. The kit's reference SDK is planned for a later release ([chapter 9](09-known-limitations.md)) |
| **Security key** | A small hardware authenticator, plugged in or tapped, that holds passkeys |
| **Sender-constrained token** | An access token tied to a key, so only its owner can use it. DPoP and mutual TLS are two ways |
| **Stored-state hash** | A fingerprint of the stored data the action depends on, taken when the ticket is created (CORE-5) |
| **Synced passkey** | A passkey that the person's platform copies between their devices. It usually carries no attestation, so it can't approve critical actions at Level 2 |
| **Test-mode hook** | A route that exists only in a test environment, so the conformance suite can read the policy and audit records, or issue an enrolment code. It never approves, redeems or signs anyone in (chapter 7) |
| **Ticket** | A single-use record of one pending approval, bound to one requester and one exact action (CORE-5) |
| **TLS** | Transport Layer Security, the encryption behind `https`. Mutual TLS also checks the client's certificate |
| **User verification** | The check, on the person's device, that the right person is present, such as a fingerprint, face or PIN (APR-2) |
| **WCAG** | Web Content Accessibility Guidelines: the standard for accessible web content |
| **Web Bot Auth** | A draft internet standard in which an agent signs its requests, so a service can verify which agent sent them |
| **WebAuthn** | The web standard behind passkeys |

## Appendix C: What the prototype has shown

The prototype is a separate service that was built before the kit, and it is the only real system the kit has been tested against. This appendix summarises what testing it showed. It leaves out run identifiers and raw results on purpose: those stay in the prototype's own records. Read it with [chapter 9](09-known-limitations.md), which says what is not covered.

### What it is

A web application with a gate, passkey approval, an audit trail and an agent-facing interface. It was used to test the ideas the kit is built on, before the specification was written. Afterwards the conformance suite was run against it, to check that the specification and the tests describe a real system.

### What it showed

- **The passkey gate held.** In a live run with one commercial agent in enforce mode, the agent could not complete a gated action without a person approving it with a passkey. The agent passed the approval link to the person, who approved on a separate device.
- **Behaviour detection did not spot a modern browser agent.** None of its signals fired for any of the agent's requests. The gate held anyway, because it applies to everyone. This is why the kit treats detection as advisory and never as the control (chapter 3).
- **Agents may declare themselves.** The agent ticked an optional box saying it was an agent, without being asked. Declarations can only make a decision stricter.
- **Synced passkeys carry no attestation.** The passkey used in the live run was a synced one with no attestation. This is part of why the kit requires attestation for critical actions at Level 2 (chapter 5, step 5).
- **The conformance suite works against a real system.** The prototype passes the tests that its configuration allows. A few tests are skipped because its setup doesn't cover them, so it makes no claim to a level.

### What testing changed in the kit

Running the suite against a real system found problems that the kit's own tests had not. Each was fixed in the kit, in the prototype, or in both:

- **A response field that should not have been there.** The prototype's ticket status endpoint returned a preview of the approval to the requester. The kit's rule is that the summary is never sent to the requester, so the prototype was fixed.
- **Canonical form.** The prototype's way of putting JSON into a fixed form differed from the standard in how it treated a few unusual values, which could have let an approval cover a different value than the one that ran. The kit now refuses such requests.
- **The retry header.** The prototype's header name did not follow current internet guidance. The kit chose `HITL-Ticket`, and accepts the older name for existing clients.
- **A forgery-protection setting.** The suite needed a way to work with services that require a forgery token on every request, so the configuration gained a setting for it.

### What it does not show

- **It is one system,** built by the people who wrote the kit.
- **Only one live agent has been tested so far,** on one task, and only some scenarios were run. Chapter 7 describes the scenarios the kit recommends.
- **Detection was not tuned or measured.** The one live agent gave nothing to tune on, so the kit makes no claim about detection rates.
- **It says nothing about services built differently,** with other languages, databases or approval flows. That is why the conformance suite works over HTTP and doesn't depend on any language.
- **It is not a certificate.** A service meets a level when its own conformance run passes, not because the prototype did.

# HGK-Approver: how the account holder approves

**Status:** Draft · **Version:** 0.1.0-draft · **Part of:** HITL Gate Kit (HGK) specification

HGK-Approver defines what an approval must prove, and the approver profiles that can prove it. A ticket (HGK-Core) moves from `pending` to `approved` only through an approver profile that meets these requirements. Conventions, terms and levels are as in [HGK-Core](HGK-Core.md), sections 1 to 3; every requirement is traced in the [requirement index](index.md).

**Profiles in this version:**

| Profile | Status |
|---|---|
| [WebAuthn](#4-webauthn-profile) | **Stable** for v0.1 (proven in the prototype) |
| [OIDC step-up](#5-oidc-step-up-profile) | **Draft** until validated with two identity providers (v0.2) |
| [CIBA with RAR](#6-ciba-with-rar-profile) | **Draft** (v0.3) |

A service claims Level 1 with at least one profile that meets APR-1 to APR-5 and APR-9 to APR-11, and with APR-12 for the service as a whole.

## 1. Approval requirements

### APR-1: Approval bound to this ticket and payload

**Level 1.** An approval MUST be cryptographically bound to the ticket ID and the ticket's request hash, through a server-issued, single-use nonce. The gate MUST recompute the expected binding from the ticket record when it verifies the approval, and MUST refuse an approval made for another ticket, or for a request hash that differs from the ticket's.

- **Rationale:** an approval that isn't bound to the exact ticket and payload can be moved to a different action.
- **Source:** prototype control W2.
- **Tested by:** `approver.binding`, `approver.payload-changed-after-challenge`.

### APR-2: The account holder, with user verification

**Level 1.** Only the ticket's account holder MAY approve, using an approver credential registered to that account, with user verification (biometric, PIN or equivalent on the authenticator). An approval by any other account, or without user verification, MUST be refused.

- **Rationale:** the control is the account holder's own decision; someone else's approval, or mere possession of a device, is not that.
- **Source:** prototype controls W1, W3.
- **Tested by:** `approver.account-holder-only`, `approver.user-verification-required`.

### APR-3: Single use of an approval

**Level 1.** An approval assertion, and the nonce or challenge it answers, MUST be usable once. The challenge MUST be consumed atomically when verified, and MUST expire after at most 5 minutes or at the ticket's expiry, whichever is sooner.

- **Rationale:** a replayed assertion would approve again without the person.
- **Source:** prototype control W2.
- **Tested by:** `approver.assertion-replay`, `approver.challenge-single-use`.

### APR-4: Summary from the ticket, on the organisation's origin

**Level 1.** The approval page MUST be served from the organisation's configured origin (HGK-Core CORE-13). It MUST show a summary of what is being approved (the action, the resource and the values that matter, such as amount and recipient) taken from the ticket record and the stored state, never from URL parameters or other request input. It MUST show the site's own origin prominently, so the person can check it.

- **Rationale:** the person approves what the page shows; a summary taken from the request, or a page on another origin, can show one thing while the ticket holds another.
- **Source:** prototype controls T8, W4; security review SA-6.
- **Tested by:** `approver.summary-from-ticket`, `approver.origin-shown`.

### APR-5: Enrolling an approver credential

**Level 1.** A password alone MUST NOT be enough to enrol an approver credential.

1. The **first** credential MUST need out-of-band proof through a channel the requesting agent can't read: for example a one-time enrolment code issued by an administrator, or identity proofing. An email or SMS link alone is not enough.
2. **Later** credentials MUST need approval with an existing credential, as a critical action (APR-9).
3. Enrolment MUST need a recent full sign-in (RECOMMENDED: within 10 minutes), and MUST NOT be possible from an approval-only session.
4. An enrolment code MUST be single use, short-lived (RECOMMENDED: at most 15 minutes), bound to one account, stored only as a hash, and protected against guessing (at least 60 bits, with a limit on wrong entries).

- **Rationale:** an agent that has the person's password could otherwise enrol its own passkey and approve its own requests.
- **Source:** prototype controls W12; prototype gap H1; security review SA-4.
- **Tested by:** `approver.enrolment-password-only-refused`, `approver.enrolment-code-single-use`, `approver.enrolment-later-credential-gated`.

### APR-6: A different device when an agent may be in the browser

**SHOULD at Level 1; MUST at Level 2 whenever there is agent evidence.** When there is agent evidence (HGK-Actor) or a suspected handover, the approval SHOULD happen away from the session that made the request, and at Level 2 it MUST when there is agent evidence. The policy chooses how strict this is (`gate.cross_device`, HGK-Policy):

1. **`session` mode (the default, and the Level 2 minimum):** the gate MUST refuse an approval made in the requesting session. Any other session of the account holder, on this device or another, may approve.
2. **`device` mode (optional, stricter):** the gate MUST also refuse an approval unless the assertion was made with an authenticator on another device: the WebAuthn hybrid transport (a phone reached by the browser's own QR code) or a roaming security key, shown by the assertion's `authenticatorAttachment` being `cross-platform`. An approval with a platform authenticator in any session MUST be refused.

In either mode the approving device MUST show the ticket summary (APR-4) and use a credential bound to the organisation's origin.

*Note:* `session` mode leaves a known risk: an agent driving the person's browser can open a second session there. The guide states this. `device` mode closes most of that gap, but `authenticatorAttachment` is reported by the browser, and people without a second device or security key can't approve at all, so a service choosing it needs an accessible fallback (for example, approval at a branch or by phone with identity checks).

Where the approval channel is not origin-bound (OIDC with a phishable method, CIBA push), the cross-device mitigations of the IETF cross-device security BCP MUST be applied: a confirmation code the person must match (APR-7), approval started by the person, and a proximity check where possible. Biometric user verification SHOULD be preferred over a PIN, which an agent driving the screen may have seen.

- **Rationale:** an agent driving the person's own browser can operate the approval page and the passkey prompt.
- **Source:** prototype gaps H2, H3; security review SA-6, SA-8.
- **Tested by:** `approver.cross-device-session-mode`; `approver.cross-device-device-mode` (run only when the policy sets `device` mode).

### APR-7: Approval fatigue

**SHOULD; the pending-approval cap is a MUST at Level 2.**

1. **Confirmation code:** the approval page SHOULD show a short confirmation code that also appears where the request was made, so the person can match them (CISA number matching). The gated response carries it in the optional `confirmation_code` field (HGK-Core section 5.1). It MUST be random, at least 4 characters from an alphabet without look-alike characters, and not derived from the ticket ID.
2. **Pending cap:** the number of `pending` tickets per user SHOULD be capped, and at Level 2 MUST be, at no more than 5 (RECOMMENDED: 3). A request over the cap MUST NOT create a ticket, and gets `rate_limited`.
3. **Cool-down:** after the person declines, new tickets for that user SHOULD be refused for a short period (RECOMMENDED: 2 minutes).
4. **Alerts:** a decline SHOULD raise an alert to the operator (HGK-Audit).

- **Rationale:** a flood of approval requests wears the person down until one is approved by mistake ("overwhelming the human in the loop", push-bombing).
- **Source:** prototype gap H4; security review SA-14.
- **Tested by:** `approver.confirmation-code`, `approver.pending-cap`, `approver.decline-cooldown`.

### APR-8: Attested authenticators for critical actions

**MUST at Level 2 for `critical` actions; MAY for other actions.** A software authenticator that an agent controls can pass every other check in this part: it signs real assertions, and it reports user verification however it likes. Attestation is how the service learns what made the credential.

1. **Critical actions need a trusted attestation.** At Level 2, the gate MUST refuse an approval of a `critical` action (HGK-Policy) unless the credential's registration carried a full attestation (an attestation certificate chain, `x5c` or the format's equivalent) that verified against a trust anchor in the service's attestation policy: a root certificate or attestation key of an authenticator model the service has approved. Registrations with `none` attestation, self-attestation, or a chain to an anchor not in the policy MUST NOT approve critical actions. A service MAY refuse such credentials at registration instead.
2. **The policy is declared.** The service's attestation policy (its trust anchors, or the FIDO Metadata Service with the authenticator certification levels it accepts) MUST be part of its declared configuration (trust anchors given as public keys go in `gate.attestation_trust_anchors`, HGK-Policy section 1.1), and SHOULD prefer device-bound authenticators with biometric user verification (APR-6). A credential whose authenticator model is later revoked or downgraded in the policy MUST stop approving critical actions.
3. **Accessible fallback.** Many people's passkeys can't be attested: synced passkeys usually send `none`. A service MUST offer an accessible way to approve critical actions for people without an attested authenticator, for example issuing a security key, or approval at a branch or by phone with identity checks. Any such route is an approver profile the policy names for the action (APR-11), is audited, and is never available to the requesting session (APR-6, APR-12).
4. **Test anchors only in test mode.** A trust anchor used for conformance testing, such as the HGK suite's virtual-authenticator key (`conformance/fixtures/test-attestation-key.pem`, whose private key is public), MUST be trusted only while the test-mode hooks are enabled (the hooks contract, `schemas/openapi.yaml`), never in production.
5. **Existing credentials.** A credential registered without a trusted attestation, including any registered before the service adopted this requirement, can't approve critical actions until the person enrols an attested one (APR-5, APR-9).

*Limits:* attestation proves which authenticator model made the credential, not who is using it. It doesn't stop an agent that knows the device PIN, where the authenticator accepts one, or a person who approves without reading; APR-4, APR-6 and APR-7 address those. The identity-provider profiles (sections 5 and 6) meet this requirement through the identity provider's own authenticator policy, and are Draft.

- **Rationale:** an agent driving the person's computer can create a software passkey on the real origin and approve its own requests; only attestation lets the server refuse it.
- **Source:** prototype gap H5; owner decision 2026-12-03 (attestation required for critical actions at Level 2).
- **Tested by:** `approver.attestation`.

### APR-9: Credential management and recovery are gated

**Level 1.**

1. Adding or removing an approver credential, and changing recovery details, MUST be `critical` gated actions in every policy (HGK-Policy POL-1).
2. Recovery that leaves the account with no approver credential MUST fall back to the first-credential rule (APR-5, item 1).
3. The account holder MUST be notified on every registered channel when an approver credential is added or removed. The notice MUST say what changed, when and on which device, and MUST NOT contain a sign-in link.
4. A credential added through `approver_credential_add` (any credential after the first) SHOULD NOT approve tickets until a cooling-off period set in the policy has passed (RECOMMENDED: 24 hours); an approval with it before then MUST be refused if a cooling-off period is set. The first credential, enrolled with out-of-band proof (APR-5), can approve at once.

- **Rationale:** if credential and recovery changes aren't gated, an agent can add its own approver and bypass every other control.
- **Source:** security review SA-4.
- **Tested by:** `approver.credential-change-gated`, `approver.credential-notice`, `approver.cooling-off`.

### APR-10: Approval page hardening

**Level 1.** The approval page and its endpoints:

1. MUST show a ticket only to its account holder, signed in; to anyone else the ticket MUST look the same as a missing one;
2. MUST block framing (`Content-Security-Policy: frame-ancestors 'none'`), and MUST send a Content Security Policy;
3. MUST protect approve and decline against cross-site request forgery;
4. MUST use `__Host-` cookies with `SameSite=Strict` for any approval-only session;
5. MUST send `Referrer-Policy: no-referrer` (the ticket ID is in the URL) and `Cache-Control: no-store`;
6. MUST escape user-controlled values in the summary;
7. MUST **block approval** when a user-controlled value in the summary contains bidirectional-control characters or confusable characters (letters from another script that look like Latin ones, or mixed scripts in one value). The page MUST show why, mark the value, show hidden characters visibly (for example `[U+202E]`) and offer no approve action; declining stays available.

- **Rationale:** the approval page is what the person trusts. Framing, forgery, leaked ticket IDs or disguised text all let an attacker obtain an approval the person didn't mean to give.
- **Source:** prototype control T8; security review SA-7; owner decision 2026-11-28 (blocking unusual characters).
- **Tested by:** `approver.page-headers`, `approver.csrf`, `approver.wrong-account-hidden`, `approver.unusual-characters-blocked`.

*Note:* blocking confusable characters will sometimes block legitimate names in non-Latin scripts. The guide covers how adopters tune what counts as confusable for their users.

### APR-11: No approval-method downgrade

**Level 1.** When it creates a ticket, the gate MUST record the approver profiles the policy allows for the action (HGK-Policy) and the policy version. An approval through any other profile MUST be refused and counts as a failed attempt (HGK-Core CORE-19). The approval page MUST offer only the recorded profiles.

- **Rationale:** an attacker who can choose a weaker method (a phishable one-time code instead of a passkey) defeats the stronger one.
- **Source:** security review SA-5.
- **Tested by:** `approver.disallowed-profile-refused`, `approver.policy-version-recorded`.

### APR-12: Delegated authority never approves

**Level 1.** A ticket MUST move to `approved` only through an approver profile (sections 4 to 6), as the account holder in person. Nothing a requester holds can stand in for that:

1. no access token can approve: not a delegated token (RFC 8693), however narrowly scoped, not one carrying `may_act`, and not one from token exchange whose subject is the account holder;
2. the approval endpoints MUST refuse a request authenticated only by a bearer token, and MUST NOT treat the requester's session or client as the approver;
3. an approval profile that uses an identity provider (OIDC step-up, CIBA) MUST obtain a fresh authentication of the person for this ticket (sections 5 and 6), never reuse a token the requester already holds.

- **Rationale:** HGK's control is the person's own approval of the exact action. A delegated token carries the agent's authority, so it can get an action gated but never approved; accepting it would let the agent approve its own request.
- **Source:** owner decision 2026-11-30 (RFC 8693 adoption); PRD principle 1.
- **Tested by:** `approver.token-cannot-approve`.

## 2. Approving and declining (all profiles)

- The gate moves a ticket from `pending` to `approved` with an atomic conditional update that also checks the ticket is still `pending` and unexpired (HGK-Core CORE-7, CORE-8).
- Declining moves `pending` to `rejected` with reason `declined`. It needs the same signed-in account holder and forgery protection as approving (APR-10), but no user verification.
- Every approval, refusal and decline is audited (HGK-Audit).

## 3. Failed approval attempts

Each refused approval submission for a ticket counts towards the ticket's failed-attempt limit (HGK-Core CORE-19) and the per-user and per-address approval rate limits (CORE-15). Refusals include: a bad, replayed or expired challenge; a challenge for another ticket or payload; another account's credential; missing user verification; a profile the ticket doesn't allow; and a credential in its cooling-off period.

## 4. WebAuthn profile

**Status: Stable.** Matches the prototype's passkey approval.

### 4.1 Registration

- `userVerification: "required"`; discoverable credentials (`residentKey: "required"`) RECOMMENDED.
- `attestation: "direct"` (or `"enterprise"` where the service manages the authenticators), and the attestation statement verified against the attestation policy (APR-8). The credential records whether it has a trusted attestation, and which anchor.
- The enrolment rules of APR-5 apply; the credential records how it was enrolled (enrolment code or existing credential), when, and from when it can approve (APR-9).

### 4.2 Approval ceremony

1. The approval page asks the gate for options for one ticket. The gate checks the account holder, the ticket state and expiry, and that the ticket allows the `webauthn` profile (APR-11).
2. The gate generates a **nonce** of at least 128 bits from a cryptographically secure random number generator, and stores it server-side with the ticket ID, the account holder and the approval session, single use, expiring as in APR-3.
3. The **challenge** is `SHA-256(UTF-8(ticket_id + "|" + payload_hash + "|" + nonce))`, where `payload_hash` is the ticket's request hash as stored (HGK-Core section 6). Ticket IDs, hashes and nonces are base64url, so `|` can't appear in them.
4. `allowCredentials` lists the account holder's approver credentials that are past their cooling-off period; `userVerification: "required"`.

### 4.3 Verification

The gate, in this order:

1. consumes the stored challenge atomically (APR-3); refuses if it is unknown, used, expired, or was issued for another ticket, account or session;
2. recomputes the expected challenge from the ticket record and the stored nonce (APR-1);
3. checks the credential belongs to the ticket's account holder (APR-2) and is past its cooling-off period (APR-9);
4. verifies the assertion: signature with the stored public key, `clientDataJSON.origin` equal to the configured origin, `rpIdHash` equal to the configured RP ID, `type` `webauthn.get`, and the user-verified flag set (APR-2);
5. moves the ticket from `pending` to `approved` (section 2).

The signature counter SHOULD be stored and updated; a counter that goes backwards MAY be treated as a signal of a cloned authenticator.

### 4.4 Another device

The approval page offers a "use another device" route (APR-6): the person opens the same approval page, on the same origin, on a second device, or uses the platform's WebAuthn hybrid transport. The other device shows the same summary and confirmation code. In `device` mode only the hybrid transport or a security key is accepted (`authenticatorAttachment` is `cross-platform`); opening the page on a phone and approving with the phone's own passkey is a platform authenticator and is refused.

## 5. OIDC step-up profile

**Status: Draft.** Not usable for a conformance claim until validated with two identity providers (v0.2).

- **Request:** an authorisation request with `acr_values` naming a phishing-resistant method, `max_age=0`, and `nonce = base64url(SHA-256(ticket_id + "|" + payload_hash + "|" + server_nonce))`, with the server nonce stored as in section 4.2.
- **Verification:** the ID token's signature, `iss`, `aud`, `nonce`, `acr` and `auth_time`. `acr` or `amr` (RFC 8176) MUST show a phishing-resistant method, and `auth_time` MUST be later than the ticket's creation, so an existing single sign-on session can't approve. The token's subject MUST be the ticket's account holder.
- **Authorization details:** the request carries one HGK authorization details object for the ticket (section 7), and the token response's `authorization_details` MUST match it exactly.
- **Cross-device:** unless the method is origin-bound, APR-6's cross-device mitigations apply.

## 6. CIBA with RAR profile

**Status: Draft** (v0.3).

- A backchannel authentication request whose `binding_message` carries the confirmation code (APR-7), and whose `authorization_details` is one HGK authorization details object for the ticket (section 7).
- The identity provider's approval MUST be bound to the ticket as in APR-1, the token response's `authorization_details` MUST match the request exactly, and APR-6's cross-device mitigations apply.

## 7. Authorization details for identity-provider profiles (RFC 9396)

**Status: Draft**, with the OIDC step-up (v0.2) and CIBA (v0.3) profiles. The WebAuthn profile doesn't use it: the service's own approval page shows the summary (APR-4).

When the person approves at an identity provider, OAuth 2.0 Rich Authorization Requests (RFC 9396) let the provider show exactly what is being approved. HGK defines one `authorization_details` type for this, so every identity provider sees the same description of a gated action. Its JSON Schema is [`schemas/hgk-authorization-details.schema.json`](../schemas/hgk-authorization-details.schema.json).

| Field | Meaning |
|---|---|
| `type` | `urn:hgk:gated-action:v1` |
| `locations` | The service's configured origin (CORE-13) |
| `actions` | The action's name in the policy, alone |
| `identifier` | The resource (type and ID), for example `invoice/INV-2041` |
| `ticket_id` | The ticket (CORE-6) |
| `payload_hash` | The ticket's request hash (CORE-5) |
| `summary` | The values that matter, as the approval page would show them (APR-4), for example `{"Amount": "1250.00 GBP", "To": "Northwind Supplies Ltd"}` |
| `confirmation_code` | The ticket's confirmation code, when it has one (APR-7) |

RFC 9396 stores a consent as a grant that can yield more than one token, and leaves replay and per-transaction binding to the implementer. An HGK approval is one-time, so a profile using these details MUST:

1. **send one object for one ticket**, built from the ticket record, never from the request (APR-4);
2. **protect it in transit:** push it (PAR, RFC 9126) or sign it (JAR, RFC 9101), because details carried through the browser can be changed (RFC 9396 section 12);
3. **check the result exactly:** the `authorization_details` the identity provider returns MUST equal what was sent, compared as exact strings with no normalisation, or the approval is refused and counts as a failed attempt (CORE-19);
4. **use the approval once:** request no refresh token, and never use the resulting grant or token for another ticket, or to approve again (APR-3, APR-12);
5. **block disguised values before sending:** a summary that APR-10 would block is never sent to the identity provider, because the service can't control how the provider displays it.

*Note:* the summary repeats values the person already sees on the requesting screen. It holds no secrets, credentials or enrolment codes (CORE-14 item 4 applies here too).

## 8. References

- W3C Web Authentication, Level 3.
- RFC 8176: Authentication Method Reference values.
- RFC 8693: OAuth 2.0 Token Exchange.
- RFC 9101: JWT-Secured Authorization Request (JAR); RFC 9126: Pushed Authorization Requests (PAR).
- RFC 9396: OAuth 2.0 Rich Authorization Requests.
- OpenID Connect Core 1.0; OpenID Connect Client-Initiated Backchannel Authentication (CIBA) Core 1.0.
- IETF draft-ietf-oauth-cross-device-security (cross-device flows: security best current practice).
- OWASP Transaction Authorization Cheat Sheet.
- CISA guidance on number matching for MFA push notifications.
- Unicode Technical Standard #39 (security mechanisms, confusables) and #9 (bidirectional algorithm).

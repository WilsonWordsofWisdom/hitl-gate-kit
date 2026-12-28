# 5. Approvers

**Status:** Draft · **Version:** 1.0.0

This chapter covers the part of the gate that people see: how the account holder proves that they approve one specific action. It is for the engineers who build the approval page and for the product and security owners who decide how strict it is. Chapter 4 covered everything up to the moment a ticket is waiting for approval. This chapter covers the approval itself.

It is organised as nine decision steps, in the order you would make the decisions:

1. **Know what an approval must prove,** the five properties every method has to meet.
2. **Choose the approver method.** Passkeys are the recommendation.
3. **Build the passkey approval,** the ceremony the person goes through.
4. **Decide how people enrol,** because attacks on approval start with getting a credential.
5. **Require attested authenticators for critical actions,** so an agent can't create its own passkey.
6. **Decide where the approval happens,** on the same session or on another device.
7. **Limit approval fatigue,** so the person isn't flooded with requests.
8. **Harden the approval page,** the screen the person trusts.
9. **Plan for accessibility and recovery,** so the control doesn't lock out the people it protects.

After the steps there is a look at the draft identity-provider methods, a list of every decision in one place, and the suite checks that cover this chapter.

## Which rules apply at which level

The kit's conformance levels are cumulative: Level 2 includes everything in Level 1, and Level 1 is the floor for any service (see [chapter 1](01-overview.md)). A requirement can also be a recommendation (SHOULD) at one level and a rule (MUST) at the next. This table shows where each step stands.

| Step | Requirements | Level 1 | Level 2 |
|---|---|---|---|
| 1. What an approval must prove | APR-1 to APR-4, APR-12 | Required | Required |
| 2. Choose the method | APR-11 (no downgrade) | Required | Required |
| 3. Build the passkey approval | APR-1 to APR-3 | Required | Required |
| 4. How people enrol | APR-5, APR-9 | Required | Required |
| 5. Attested authenticators | APR-8 | Not required | **Required for critical actions** |
| 6. Where the approval happens | APR-6 | Recommended | **Required when there is agent evidence** |
| 7. Approval fatigue | APR-7, CORE-18, CORE-19 | Recommended | **Pending cap, superseding and attempt limit required;** confirmation code, cool-down and alerts recommended |
| 8. The approval page | APR-4, APR-10 | Required | Required |
| 9. Accessibility and recovery | APR-8 item 3, APR-9 | Recovery rules required | **Accessible fallback required** (it comes with step 5) |

Each step below starts with a line saying what level it needs.

## Step 1: Know what an approval must prove

**Level:** required at Level 1 and above.

An approval is a claim that this account holder, in person, agreed to this exact action. The kit breaks that into requirements that every approver method has to meet:

| The approval must be... | Requirement |
|---|---|
| Tied to one ticket and one request, so it can't be moved to another action | APR-1 |
| Made by the account holder, with a check that the person is present (a fingerprint, face or PIN on their device) | APR-2 |
| Usable once | APR-3 |
| Shown on the organisation's own page, with a summary taken from the ticket, never from the request | APR-4 |
| Impossible to give by a token or delegated authority | APR-12 |

The last point is important in a service used by agents. An agent can be given permission to ask for an action, but nothing it holds can approve. The approval endpoints refuse a request that is authenticated only by a bearer token (APR-12).

## Step 2: Choose the approver method

**Level:** required at Level 1 and above, with at least one stable profile.

An approver method is called a **profile**. The kit defines three, and only one is ready.

| Profile | Status | What it uses | Use it for v1.0? |
|---|---|---|---|
| **WebAuthn** (passkeys) | Stable. It is what the prototype uses | A passkey on the person's device, checked by the service itself | **Yes** |
| **OIDC step-up** | Draft until it has been validated with two identity providers (planned for a later release, chapter 9) | A fresh sign-in at your identity provider | No |
| **CIBA** | Draft (planned for a later release, chapter 9) | A push request to the person's device through your identity provider | No |

OIDC stands for OpenID Connect, the common sign-in standard, and CIBA for Client-Initiated Backchannel Authentication, which asks the person's device to approve without a browser redirect. Both let an identity provider do the approval. A service can't claim a conformance level using a draft profile.

**Recommendation: use WebAuthn.** A passkey is tied to your website's address, so a fake page can't use it (chapter 2, threat 9). The rest of this chapter assumes it. The draft profiles are described briefly at the end.

You can allow different profiles for different actions with `gate.action_profiles` in the policy. The ticket records which profiles are allowed for its action when it is created, and an approval by any other profile is refused (APR-11). That stops an attacker steering the person to a weaker method.

## Step 3: Build the passkey approval

**Level:** required at Level 1 and above.

1. The person opens the approval link (`continue_url`) on your page. The page asks the gate for a challenge for this one ticket.
2. The gate checks that the person is signed in as the account holder, that the ticket is pending and not expired, and that the ticket allows passkeys. It then creates a random one-time **nonce** (at least 128 bits) and stores it with the ticket.
3. The challenge sent to the person's device is a hash of the ticket ID, the request hash and that nonce. The hash is how the passkey signature ends up covering this exact request (APR-1).
4. The person sees the summary, checks it, and confirms with their fingerprint, face or PIN. The device signs the challenge.
5. The gate verifies the result in a fixed order: it consumes the challenge (once only), recomputes the expected challenge, checks the credential belongs to this account holder and is past any cooling-off period, checks the signature, the origin and the user-verified flag, and only then moves the ticket from `pending` to `approved`.

The exact steps and the challenge formula are in the HGK-Approver specification, section 4 ([spec/HGK-Approver.md](../spec/HGK-Approver.md)). If you use an established WebAuthn library, check that it lets you control the challenge and the verification order. Don't use one that generates and checks challenges in a way you can't tie to the ticket.

**Declining** is simpler. The person signs in, presses decline, and the ticket becomes `rejected`. It needs the same forgery protection, but no passkey check (HGK-Approver section 2). Make declining as easy as approving. A person who can't easily say no is more likely to say yes by mistake.

### Registering a passkey

When a passkey is created for approving:

- Require user verification, so the device checks the person and not only that they hold it.
- Prefer discoverable credentials.
- Ask for direct attestation (the device's proof of what make and model it is), and check it against your attestation policy. Attestation is needed for critical actions at Level 2 (step 5).
- Record how the credential was enrolled, when, and from when it can approve.

## Step 4: Decide how people enrol

**Level:** required at Level 1 and above.

How a person gets their first passkey is where attacks start. If a password were enough to enrol one, an agent with the password could enrol its own passkey and approve its own requests (chapter 2, threat 7). The kit closes this in four ways (APR-5, APR-9).

**First credential.** It needs proof through a channel the agent can't read. The usual way is a one-time **enrolment code** issued by an administrator and given to the person directly (in person, or by a trusted call). An email or text message link alone is not enough. The code must be:

- single use,
- short-lived (recommended: at most 15 minutes),
- tied to one account,
- stored only as a hash,
- hard to guess (at least 60 bits), with a limit on wrong entries.

**Recent sign-in.** Enrolment needs a full sign-in within the last 10 minutes (recommended), and can't be done from a session that exists only for approving.

**Later credentials.** Adding a second passkey, such as a new phone, is itself a gated critical action. The person approves it with an existing passkey (`approver_credential_add`).

**Notice and cooling-off.** Whenever a credential is added or removed, the account holder is told on every registered channel. The message says what changed, when and on which device, and contains no sign-in link. A new credential can't approve anything until a cooling-off period has passed, which you set in the policy (`gate.credential_cooling_off_seconds`, recommended 24 hours). The first credential isn't held back.

**Plan for more than one passkey from the start.** Encourage people to enrol two, for example a phone and a security key, so a lost phone isn't a lockout.

## Step 5: Require attested authenticators for critical actions

**Level:** not required at Level 1. Required at Level 2, for critical actions only.

A software passkey that an agent controls can pass every other check. It signs real assertions and reports user verification however it likes. The only way the service can tell is **attestation**, the device's certificate showing what made the credential.

At Level 2, an approval of a critical action is refused unless the credential was registered with a full attestation that verifies against a trusted anchor in your attestation policy (APR-8). In practice:

1. **Write an attestation policy.** List the authenticator models you trust, by their certificate roots (`gate.attestation_trust_anchors` in the policy), or use the FIDO Metadata Service and say which certification levels you accept. Absent or empty means none is trusted, and then no one can approve critical actions.
2. **Keep test anchors out of production.** The conformance suite uses a test key whose private part is public. It must be trusted only while the test-mode hooks are on, and never in production (APR-8 item 4).
3. **Expect many people to fail the check.** Passkeys that sync between a person's devices usually send no attestation, so they can't approve critical actions. Credentials registered before you adopted this rule can't either, until the person enrols an attested one.
4. **Offer an accessible fallback** (step 9). It is a requirement, not an extra (APR-8 item 3).

Be clear about what attestation does and doesn't do. It shows what device made the credential. It doesn't show who is using it. It doesn't stop an agent that knows a device PIN, or a person who approves without reading.

## Step 6: Decide where the approval happens

**Level:** recommended at Level 1. Required at Level 2 whenever there is evidence that an agent is involved.

An agent that drives the person's own browser can operate the approval page and the passkey prompt (chapter 2, threat 5). The kit's answer is to make the approval happen away from the session that asked, with two settings (APR-6, `gate.cross_device`):

| Setting | What it refuses | Cost |
|---|---|---|
| `session` (default) | An approval made in the same session that made the request. Any other session of the account holder is accepted, on this device or another | Doesn't stop an agent that opens a second session in the same browser |
| `device` | Everything `session` refuses, and any approval made with an authenticator built into the device being used. It accepts only a phone reached through the browser's own QR code (the WebAuthn hybrid transport) or a security key | People without a second device or a security key can't approve at all |

At Level 1 this is a recommendation. At Level 2 it is required whenever there is evidence that an agent is involved, and `session` is the minimum. For the actions where the harm is serious, choose `device`, and design the fallback below at the same time.

Whichever you choose, the approving device must show the ticket summary and use a credential tied to your organisation's origin. Prefer fingerprint or face checks to a PIN. A PIN may have been seen by an agent driving the screen.

## Step 7: Limit approval fatigue

**Level:** recommended at Level 1. At Level 2 the pending cap, superseding of older tickets and the failed-attempt limit are required. The confirmation code, the decline cool-down and alerts stay recommended.

Three settings limit approval fatigue (chapter 2, threat 6) at the approval end:

| Setting | What it does | Suggested value |
|---|---|---|
| Confirmation code | A short random code on the approval page that also appears on the requester's screen, so the person can match them (APR-7). At least 4 characters, no look-alike characters, not derived from the ticket ID | On |
| `gate.max_pending` | How many pending tickets a user can have. A request over the cap gets `rate_limited` | 3 (the most allowed is 5) |
| `gate.decline_cooldown_seconds` | A pause on new tickets after the person declines | 120 |

`gate.max_failed_attempts` (default 5) rejects a ticket after that many refused approval submissions. The kit shows a warning for a higher value (CORE-19).

## Step 8: Harden the approval page

**Level:** required at Level 1 and above.

The approval page is what the person trusts, so it has to be hard to abuse (APR-4, APR-10).

- **Show who is asking and what for.** Show the action, the resource and the values that matter (such as amount and recipient). Take them from the ticket and the stored state, never from the link.
- **Show your own origin prominently.** It is the person's check against a copy of the page.
- **Show the ticket only to its account holder,** signed in. Anyone else sees what they would see for a ticket that doesn't exist.
- **Block framing** (`frame-ancestors 'none'`) and send a Content Security Policy.
- **Protect approve and decline from cross-site forgery.**
- **Use `__Host-` cookies with `SameSite=Strict`** for an approval-only session.
- **Send `Referrer-Policy: no-referrer` and `Cache-Control: no-store`,** because the ticket ID is in the link.
- **Escape every user-controlled value** in the summary.
- **Block approval when a value looks disguised.** If a user-controlled value contains bidirectional-control characters, or letters from another script that look like Latin ones, or a mix of scripts, the page must show why, mark the value, show hidden characters as text (for example `[U+202E]`), and offer no approve button. Decline stays available.

### Tuning the block on unusual characters

The last rule will sometimes stop legitimate names. A payee written entirely in Arabic, Chinese or Cyrillic isn't an attack. This is guidance for adopters, and the specification leaves the exact rule to you. A reasonable approach, if your users write in several scripts:

- **Always block** bidirectional-control characters. They have almost no legitimate use in a payee name.
- **Block mixed scripts** within one word, such as Latin and Cyrillic letters together, which is the usual look-alike trick.
- **Don't block** a value that is entirely in one script that your users use. Check your own users' scripts and names.
- **Test with real examples** from your users before you turn the block on, and record what you allowed and why.
- **Give blocked people a way through.** Decline is always available, and your fallback for critical actions (step 9) can handle a value that is blocked but legitimate.

The conformance suite can test this only if your service has an action with a user-controlled value on the page. That test is skipped when there is none, so check by hand in that case.

## Step 9: Plan for accessibility and recovery

**Level:** the recovery rules are required at Level 1. The accessible fallback for critical actions is required at Level 2.

A control that locks out the people it protects will be turned off or worked around. Plan these from the start.

**Make the page usable by everyone.** We recommend building the approval page to Web Content Accessibility Guidelines (WCAG) 2.2 level AA. In particular:

- It works with a keyboard and a screen reader, and the summary is real text, not an image.
- Nothing depends on colour alone, and the confirmation code is readable aloud.
- The 10-minute ticket limit is stated on the page, with a clear way to ask again when it expires.
- Declining is as easy to reach as approving.

**Offer a fallback for people who can't use a passkey.** The kit requires an accessible way to approve critical actions for people without an attested authenticator, for example issuing a security key, or approval at a branch or by phone after identity checks (APR-8 item 3). Such a route is an approver profile named in the policy for that action (APR-11). It must be audited and never available to the session that made the request (APR-6, APR-12). Your own policy has to say which routes exist, and who may operate them. The kit does not supply the procedure.

**Plan for a lost passkey.**

- Recovery that leaves an account with no passkey falls back to the first-credential rule: an enrolment code and out-of-band proof (APR-9 item 2).
- Changing recovery details is a gated critical action, with a notice to the account holder (APR-9).
- Every other way into the account, such as a password reset by email, can undo these protections. List them all and decide how each is handled (chapter 2, threat 7).
- Tell people what to do if they lose a device, and how long recovery takes.

## The identity provider profiles [DRAFT]

**OIDC step-up** sends the person to your identity provider for a fresh sign-in with a phishing-resistant method. It checks the ID token for the right subject, a recent authentication time and a method shown as phishing-resistant, and ties the request to the ticket through the nonce. **CIBA** asks the person's device to approve through the provider, with the confirmation code in the binding message.

Both can show the person the details of the action through OAuth Rich Authorization Requests (RFC 9396), using one HGK-defined type, so every provider sees the same description (HGK-Approver section 7). Both profiles must obtain a fresh authentication for this ticket and never reuse a token the requester already holds (APR-12).

They are draft, so don't use them for a conformance claim in v1.0. If you plan to use one later, the cross-device protections are required (confirmation code, approval started by the person, a proximity check where possible), because these channels aren't tied to your origin in the way a passkey is (APR-6).

## How the suite checks this

| Area | Checks (examples) |
|---|---|
| Binding and replay | `approver.binding`, `approver.payload-changed-after-challenge`, `approver.assertion-replay`, `approver.challenge-single-use` |
| Who approves | `approver.account-holder-only`, `approver.user-verification-required`, `approver.token-cannot-approve` |
| Enrolment | `approver.enrolment-password-only-refused`, `approver.enrolment-code-single-use`, `approver.enrolment-later-credential-gated`, `approver.credential-change-gated`, `approver.credential-notice`, `approver.cooling-off` |
| Attestation | `approver.attestation` |
| Where it happens | `approver.cross-device-session-mode`, and `approver.cross-device-device-mode` when the policy sets `device` mode |
| Fatigue | `approver.confirmation-code`, `approver.pending-cap`, `approver.decline-cooldown` |
| The page | `approver.summary-from-ticket`, `approver.origin-shown`, `approver.page-headers`, `approver.csrf`, `approver.wrong-account-hidden`, `approver.unusual-characters-blocked` |
| Downgrade | `approver.disallowed-profile-refused`, `approver.policy-version-recorded` |

Chapter 7 explains how to run them. Some can't be tested from outside: for example, whether your fallback route is run well. An assessor has to look at that.

## Decisions to record

Write these down before you build the approval page. They set how strict the approval is, and an assessor will ask for them.

1. **Which profile.** WebAuthn, unless you have a strong reason.
2. **`session` or `device` mode**, per the harm of your critical actions.
3. **Your attestation policy,** the list of trusted authenticator models, if you claim Level 2.
4. **How people get their first passkey,** who issues enrolment codes, and how they check who they are talking to.
5. **Your fallback route** for people who can't use an attested passkey, who runs it and how it is audited.
6. **The settings:** cooling-off period, pending cap, decline cool-down and failed-attempt limit.
7. **Your rule for unusual characters,** based on the scripts your users write in.
8. **Every other recovery route** into the account, and whether each is gated.

Next, [chapter 6](06-rollout.md) shows how to switch the gate on in stages.

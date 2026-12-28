# 2. Threat model

**Status:** Draft · **Version:** 1.0.0

This chapter says what the HITL Gate Kit (HGK) defends against, which requirements do the defending, and what risk is left. It is for system owners deciding whether the remaining risk is acceptable, and for assessors checking the claim.

Every threat below has the same four parts: what happens, what stops it, what is left, and what you have to do. The "what is left" part is the one to read most carefully. The kit makes some attacks impossible and others harder, and it says which is which.

## What is being protected, and from whom

**Protected:** the irreversible actions in an account (submit, pay, delete, change recovery details), and the account holder's control over them.

**The attackers the kit plans for:**

| Attacker | What they can do |
|---|---|
| A **manipulated agent** | An agent working for the person, but steered by someone else, for example by instructions hidden in a web page, an email or a document it reads. This is called prompt injection |
| An **over-reaching agent** | An agent that means well but goes further than the person intended |
| A **covert agent** | An agent that hides the fact that it is an agent |
| Someone holding a **stolen session or token** | Another party using a signed-in session cookie, or an access token, that belongs to the person or their agent |
| Someone with the person's **password** | Another party who can sign in as the person, but has no passkey |
| A **misconfiguration** | Not an attacker, but the most common way a gate stops working |

**What the kit trusts:** your service's own code and servers, your identity provider, and the account holder's own device and judgment. It assumes the account holder is not the attacker. It does not protect against an attacker who controls your servers or who has fully taken over the person's device.

## Summary

| # | Threat | Main defences | Risk left (our assessment) |
|---|---|---|---|
| 1 | Manipulated agent | CORE-1, CORE-2, APR-12, APR-4, CORE-14 | **Medium**: the person can still approve something harmful that looks fine |
| 2 | Over-reaching agent | CORE-1, CORE-2, CORE-5 | **Low**: if every action that matters is gated |
| 3 | Covert agent | ACT-1, ACT-2, ACT-3 | **Low** on its own; see threat 5 |
| 4 | Stolen session or token | CORE-10, APR-12, CORE-15 | **Medium** for bearer tokens; **Low** with sender-constrained tokens |
| 5 | Agent in the person's own browser | APR-6, APR-8, APR-4 | **Medium to high**, and it does not go away |
| 6 | Approval fatigue | CORE-15, CORE-18, CORE-19, APR-7 | **Medium** |
| 7 | Enrolment takeover | APR-5, APR-9, APR-8 | **Low to medium**, depending on your recovery routes |
| 8 | Misconfiguration | CORE-16, POL-1, CORE-3, POL-2 | **Medium**: tests find it at one moment, not for ever |
| 9 | Tampering, replay and phishing of the approval | CORE-5 to CORE-9, CORE-11, CORE-13, CORE-17, APR-1 to APR-4, APR-10 | **Low** |

The risk ratings are our own judgment, not measurements. They are a starting point for your own assessment.

Some requirements apply from Level 2, not Level 1. The defences for threats 5 and 6 depend on it, so read the level in the text. A "SHOULD" is a recommendation. A "MUST" is a rule.

## Threat 1. A manipulated agent

**What happens.** Text the agent reads tells it to do something the person never asked for: pay a fee, delete a record, change a contact address. The agent has the person's permissions, so the request looks legitimate.

**What stops it.**

- Every state-changing action passes through one gate, and the policy decides on the server whether it needs approval (CORE-1, CORE-2). The agent cannot choose its own permissions. A header or value it sends can't loosen the decision.
- The agent cannot approve its own request. Approval is a separate step by the account holder, and no token, delegated authority or scoped permission can stand in for it (APR-12).
- The summary the person approves comes from the ticket on the service's own page, not from the request or a link, so the agent can't rewrite it (APR-4).
- Messages sent back to the agent are built from fixed templates and contain no text a user or third party wrote, so the service itself doesn't become a route for injected instructions (CORE-14).

**What is left.** The gate makes sure a person decides. It cannot make sure they decide well. If the manipulated request is plausible, the person may approve it, and the kit has no way to tell. An attacker who controls what the agent asks for can aim at the moment of approval.

**What you must do.** Make the approval summary specific: what, how much, to whom. Gate every irreversible action, because a manipulated agent will use whichever one you left open ([chapter 3](03-choosing-what-to-gate.md)). Tell people to read the summary, and to decline what they didn't ask for.

## Threat 2. An over-reaching agent

**What happens.** An agent does more than the person meant, such as paying when asked only to prepare a payment, or deleting when asked to tidy.

**What stops it.** The same defences as threat 1. A ticket is also bound to one exact request: the user, the requester, the action, the resource and a hash (a fingerprint) of the request, so approval for one payment can't be used for another (CORE-5). If the underlying data changes after approval, the action does not run (CORE-11).

**What is left.** Only the actions you gate. An action left ungated can be done freely by any agent that has access to the account.

**What you must do.** Treat the list of gated actions as the real boundary of your protection, and review it when you add features. Unlisted actions are denied by default, and a test checks that no route bypasses the gate (CORE-1, CORE-2).

## Threat 3. A covert agent

**What happens.** An agent hides that it is one: it looks like a normal browser, behaves like a person, and doesn't declare itself.

**What stops it.** The design does not depend on spotting it. A requester is `unknown` by default and can't lower its own class, and Level 1 must be safe when every requester is `unknown` (ACT-1). Evidence that a requester is an agent can only make a decision stricter, never looser, and a class raised during a session is not lowered later (ACT-2 and ACT-3, at Level 2).

**What is left.** Detection is advisory and can be wrong in both directions. The gate still holds in that case, because it applies to everyone. What detection cannot do is trigger the stricter rules (such as approving on a different device, threat 5) for an agent it fails to spot.

**What you must do.** Don't treat detection as protection, and don't buy it as a replacement for the gate. If you use it, use it only to make decisions stricter.

## Threat 4. Stolen sessions and tokens

**What happens.** An attacker gets a signed-in session cookie, or an access token issued to an agent or a client application, and uses it to make requests as the person.

**What stops it.**

- A ticket can only be redeemed by the requester that created it: the same web session, or the same client acting for the same user (CORE-10). A different actor acting for the same user and client is a different requester. A request from anyone else gets `ticket_invalid`.
- A token must have been issued for your service (its audience). The gate must not accept a token meant for another service, including one passed along by an intermediary (CORE-10).
- No token can approve anything (APR-12). The most an attacker with a stolen token can do is ask for approvals and use any that the person grants to that same requester.
- Limits on how fast tickets can be created and approvals attempted slow an attacker (CORE-15, Level 2).

**What is left.** A stolen bearer token (one that works for whoever holds it) still lets the thief act as that requester. They can create a request and redeem it if the person approves. The kit recommends sender-constrained tokens (tokens bound to a key the holder must prove, such as DPoP or mutual TLS), which make a stolen token much less useful, and Level 3 is expected to require them. At Levels 1 and 2 this is a recommendation.

**What you must do.** Use short-lived tokens. Prefer sender-constrained tokens where your platform supports them. Treat a token leak as an incident (see [chapter 8](08-operations.md)). Consider that a stolen session can also flood the person with approval requests (threat 6).

## Threat 5. An agent in the person's own browser

This threat corresponds to two gaps found in the prototype, labelled H2 and H3 in the kit's records. It is the hardest of the set.

**What happens.** An agent that drives the person's own browser (a "computer-use" agent) operates the screen the way the person does. It can open the approval page, click Approve and answer the passkey prompt. If the passkey is unlocked by a PIN and the agent has seen the PIN, it can type it.

**What stops it.**

- **Approve away from the requesting session (APR-6).** When there is evidence that an agent is involved, the gate must refuse an approval made in the session that made the request. At Level 2 this is a MUST whenever there is agent evidence. At Level 1 it is a SHOULD. The default `session` mode only requires another session of the account holder, which can be a second browser window.
- **`device` mode (optional, stricter).** The approval must come from an authenticator on another device, such as a phone reached by QR code or a security key. This closes most of the gap, but people without a second device or a key can't approve at all, so a service that chooses it needs an accessible fallback.
- **Attestation for critical actions (APR-8, Level 2).** A critical action (a gated action the policy marks as stricter, such as changing recovery details) can only be approved by a passkey whose make and model the service can verify, so an agent can't create a software passkey of its own and use it.
- **The summary and origin on the approval page (APR-4)** and a preference for biometric checks over a PIN, which a screen-driving agent may have seen.

**What is left.** In `session` mode, an agent driving the person's browser can open a second session in that browser and approve there. `device` mode narrows this, but it relies on what the browser reports about the authenticator, so it is not tamper-proof, and it needs a second device that people don't always have. And the rules only start to apply when the service has evidence that an agent is involved. A covert agent that gives no evidence (threat 3) is not forced onto another device at Level 1. If an agent has complete control of the person's computer, including their fingerprint sensor or their PIN, no web control can tell it from the person.

**What you must do.** For actions where the harm is serious, choose `device` mode and plan the fallback for people who can't use it. Prefer biometric passkeys. Do not describe the gate as protection against full device compromise.

## Threat 6. Approval fatigue

This corresponds to the prototype gap H4.

**What happens.** An attacker, or a misbehaving agent, floods the person with approval requests until a tired or irritated person approves one by mistake. This is sometimes called push-bombing.

**What stops it.**

- A new request for the same action and resource replaces the earlier pending one, so approvals don't pile up (CORE-18, Level 2).
- A ticket is rejected after a small number of failed approval attempts, at most 5 (CORE-19, Level 2).
- Ticket creation and approval attempts are rate limited per user and per network address (CORE-15, Level 2).
- A confirmation code appears on both the approval page and the screen where the request was made, so the person can check that they match (APR-7). The number of pending tickets per user is capped at 5 or fewer, and 3 is recommended. After a decline, new requests for the account are refused for a short period (recommended 2 minutes), and a decline should raise an alert to the operator (APR-7).

**What is left.** Limits bound how many requests can reach the person. They do not make a request that reaches them less convincing. The confirmation code, cooldown and alert are SHOULD at Level 2, and only the pending cap is a MUST. Alerts only help if someone reads them.

**What you must do.** Choose the pending cap and the cooldown for your users and say so in your documentation. Alert on declines and on spikes in approval requests ([chapter 8](08-operations.md)).

## Threat 7. Enrolment takeover

This corresponds to the prototype gap H1.

**What happens.** An attacker who has the person's password, but no passkey, adds a passkey of their own, or changes the recovery details, and then approves their own requests.

**What stops it.**

- A first passkey can only be enrolled with a single-use enrolment code, and a password-only session can't enrol one (APR-5).
- Adding or removing a passkey, and changing recovery details, are themselves gated critical actions. The account holder is notified, and a new passkey can't approve anything for a cooling-off period, recommended 24 hours (APR-9).
- Critical actions need an attested authenticator, so a software passkey the attacker creates can't approve them (APR-8, Level 2).
- The credential cannot be downgraded to a weaker approval method that the policy doesn't allow for the action (APR-11).

**What is left.** The cooling-off period is a SHOULD. And the kit only covers the routes it knows about. Any other way into an account, such as a password reset link sent by email, a call-centre reset or a support override, can undo the protection. People whose passkeys can't be attested need an accessible fallback for critical actions, which you must design and audit (APR-8).

**What you must do.** List every way an account's credentials or recovery details can change in your service, and put each behind the gate, or accept the risk in writing. Notify the account holder of every credential change.

## Threat 8. Misconfiguration

This corresponds to the prototype gap H6.

**What happens.** The gate is correct but is set up so that it doesn't hold: observe mode (which records `gate` decisions without enforcing them) is left on, the policy is looser than it should be, a route skips the gate, or an error is treated as permission.

**What stops it.**

- Observe mode needs two settings, an end time at most 24 hours ahead, can only be set by configuration (never by a request), turns itself off, never covers critical actions, and raises an alert and a notice to users (CORE-16, Level 2).
- A policy that gives any requester class looser treatment than `unknown` is refused at start-up (POL-1).
- If the gate can't decide, the answer is `gate`, or `deny` for a critical action, never `allow` (CORE-3).
- An external policy engine can only make a decision stricter, and its errors fail closed (POL-2).
- A test checks that every gated action is gated and that no alternative route skips the gate (CORE-1).

**What is left.** The conformance suite shows the service held on the day it ran. It does not stop someone changing the configuration tomorrow. A new route added in the next release can bypass the gate.

**What you must do.** Run the suite in your build pipeline, not once. Review changes to the policy, the observe-mode settings and any new route. Alert on observe mode being switched on.

## Threat 9. Tampering, replay and phishing of the approval itself

**What happens.** The attacker doesn't attack the person. They attack the approval: changing what was approved after the fact, replaying an old approval, redeeming it twice, or sending the person to a convincing but fake approval page.

**What stops it.**

- Approval covers exactly one request: the hash covers the method, route, query and canonical body (CORE-5). Its challenge is bound to that ticket and payload, and used once (APR-1, APR-3).
- A ticket expires (at most 10 minutes), moves only through fixed states, and can be redeemed once. Checking it, consuming it and running the action are one atomic unit, so two retries can't both run it and the data can't change between the check and the action (CORE-7 to CORE-9, CORE-17).
- If the stored data changed after approval, the action is refused (CORE-11).
- Links to the approval page are built only from your configured origins, never from the request's `Host` header (CORE-13). The page shows the origin and the summary from the ticket, and is hardened against framing and forged requests (APR-4, APR-10). A passkey only works on the origin it was created for, so a fake page can't use it.

**What is left.** Little, for passkeys. The draft OIDC and CIBA approvers rely on the identity provider and are less well tested, and for them the kit asks for a confirmation code and the other mitigations in the cross-device security guidance (APR-6, APR-7).

**What you must do.** Use the WebAuthn passkey approver for v1.0 unless you have a strong reason not to ([chapter 5](05-approvers.md)).

## What the kit cannot stop

Whatever you choose, these stay outside the kit's control:

- A person who approves without reading, or is deceived by a plausible summary.
- An attacker who has taken full control of the person's device, their authenticator and their PIN or fingerprint.
- Actions you leave ungated, and weaknesses in the service logic behind the gate.
- Someone with access to your servers, your policy file or your identity provider.
- Denial of service. Rate limits limit approval flooding, not an attack that takes the service down.

## Decisions to record

Write these down before you build. They set how much of each threat remains for your service.

1. **Which actions are gated** ([chapter 3](03-choosing-what-to-gate.md)). This sets how much of threats 1 and 2 remains.
2. **Which level to claim.** Level 2 is needed for the defences to threats 5 and 6 to apply fully.
3. **Same-device or other-device approval** for serious actions (threat 5), and the fallback for people who can't use it.
4. **Which credential and recovery routes you have** (threat 7), and whether each is gated.
5. **Who watches the alerts** (threats 6 and 8), and how the suite runs in your pipeline.
6. **Whether to require sender-constrained tokens** (threat 4).

Write down the residual risk you accept for each. The [requirement index](../spec/index.md) shows which tests back each defence, and [chapter 9](09-known-limitations.md) lists the gaps the kit has not yet closed.

Next, [chapter 3](03-choosing-what-to-gate.md) helps you choose the actions to gate.

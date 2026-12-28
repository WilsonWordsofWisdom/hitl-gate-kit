# 9. Known limitations and roadmap

**Status:** Draft · **Version:** 1.0.0

This chapter says plainly what the kit does not do, what risk is left, and what might come next. It is for owners and assessors deciding whether the kit is enough for their service, and for anyone planning around later releases. It has no requirements of its own. Read it with [chapter 2](02-threat-model.md), which explains each threat, and chapter 10, which has the requirement checklist.

Every item follows the same pattern: what is missing or left over, what it means for you, what to do now, and whether anything is planned. "Planned" means the plan lists it for a release. "Candidate" means it has been looked at, is not scheduled, and may never be built.

## What this release covers

- **Complete and ready to use:** the specification, the schemas, the conformance suite, this guide, and the passkey (WebAuthn) approver.
- **Draft:** the OIDC step-up and CIBA approvers. They can't support a conformance claim.
- **Not yet available:** Level 3, which needs the MCP profile and its tests (planned for v3.0), and the reference SDK (planned for v2.0).
- **Tested against one real system:** the prototype is the only service that has run the conformance suite. A few tests are skipped for it, because its setup doesn't cover them. It is evidence that the specification can be built, not a claim that it meets a level. No other implementation has been tested yet.

## Part 1: Risk that remains in the approval

These are the gaps in the approval step itself. They are labelled H1 to H6 in the kit's records, which come from the prototype's research. The labels are kept so you can trace them. [Chapter 2](02-threat-model.md) explains each threat.

### Agent in the person's own browser (H2 and H3)

- **What is left.** In `session` mode, an agent driving the person's browser can open a second session in that browser and approve there. `device` mode narrows this, but the check relies on what the browser reports about the authenticator, so it is not tamper-proof. People without a second device or a security key can't approve at all in `device` mode. And if an agent knows a device PIN, a passkey protected by a PIN can be used by it.
- **What to do now.** Choose `device` mode for the actions where harm is serious, and plan the accessible fallback. Prefer fingerprint or face checks to a PIN.
- **Roadmap.** None. No web control can tell a person from an agent that has full control of their computer. The kit narrows the problem and says so.

### Approval fatigue (H4)

- **What is left.** The limits (a cap on pending approvals, a cool-down, a limit on failed attempts) bound how many requests reach a person. They don't make a request less convincing. At Level 2 only the pending cap is required. The confirmation code, the cool-down and the alert on declines are recommendations.
- **What to do now.** Set the cap and cool-down to values you can explain, alert on declines, and keep the gated list short ([chapter 3](03-choosing-what-to-gate.md)).
- **Roadmap.** None planned.

### Passkeys that can't be attested (H5)

- **What is left.** Critical actions need an attested authenticator at Level 2. Passkeys that sync between a person's devices usually send no attestation, so they can't approve critical actions. A service that relies only on synced passkeys can't reach Level 2. Other actions can still be approved with unattested passkeys. Attestation shows what device made the credential, not who is using it.
- **What to do now.** Offer security keys or device-bound passkeys for critical actions, and run the accessible fallback ([chapter 5](05-approvers.md), steps 5 and 9).
- **Roadmap.** None planned.

### Addressed, with a smaller risk left (H1 and H6)

- **Enrolment takeover (H1)** is closed for the routes the kit covers: enrolment codes, gated credential changes, notices and a cooling-off period. What remains is every route the kit doesn't see, such as a password reset by email. You must list and gate those yourself ([chapter 2](02-threat-model.md), threat 7).
- **Observe-mode misconfiguration (H6)** is bounded by the time limit and the automatic end. What remains is a changed configuration or a new route after the test. Run the conformance suite on every release ([chapter 7](07-testing.md)).

## Part 2: Standards that could close more gaps

The prototype's research looked at four open standards for four further gaps, labelled G6 to G9, and one related gap, G3. This list comes from that research. It is not a decision. None of them replaces the passkey gate. Each would strengthen a layer around it.

| Gap | In plain words | Standard looked at | What it would close | Roadmap |
|---|---|---|---|---|
| **G3** | No standard way for an agent to start an approval on the person's phone | OpenID CIBA with Rich Authorization Requests | A real phone channel, with the exact action shown | **Planned** for v3.0 (the CIBA approver profile) |
| **G6** | Revocations and risk changes stay inside one service | OpenID Shared Signals Framework (events such as "session revoked") | Cross-system revocation, when a second system listens | Candidate, not scheduled |
| **G7** | An agent's signature doesn't cover the request body | HTTP Content-Digest (RFC 9530) | Attribution: proof that a named agent signed this exact body. For agents that sign | **Planned** for v3.0, with the stricter Web Bot Auth rules |
| **G8** | OAuth tokens aren't tied to one action or application | OAuth Rich Authorization Requests (RFC 9396) | Least privilege: a stolen token can do less. For agents that send it | Partly: the kit defines the authorisation details type for the identity-provider approvers. Using it to narrow agent tokens is a candidate |
| **G9** | No positive "real person on a real device" signal | Privacy Pass | A device signal. It is not proof of a person, and an agent driving the person's own browser passes it | Candidate, not scheduled. It would only be an input to detection, never a gate |

What these mean for you now:

- **Detection stays advisory.** Nothing here makes detection a control. The gate holds because it applies to everyone ([chapter 3](03-choosing-what-to-gate.md)).
- **Token theft** is limited by short lifetimes and by sender-constrained tokens, which are recommended and expected at Level 3 (CORE-10).
- **Cross-system revocation** isn't available. If a session or token is revoked in your identity system, make sure your service honours it, and check this in your incident steps ([chapter 8](08-operations.md)).

## Part 3: Payments

The kit treats a payment as any other action that can't be undone. List it, gate it, and mark it critical ([chapter 3](03-choosing-what-to-gate.md)). The approval page shows the amount and the recipient from the ticket, and the person approves that exact request.

What the kit does not do is implement payment-specific standards, such as Secure Payment Confirmation, AP2 (signed mandates for agent payments) or the card networks' agent protocols. They are listed as non-goals, and treated as optional notes. In practice:

- **Your payment provider may have its own rules,** for example for strong customer authentication. They may be stricter than the kit, or may need a different approval flow. Check them with your provider before you rely on the gate alone.
- **The kit is not certified for any regulation.** A conformance level is a statement about behaviour, not about legal compliance.
- **These standards may be complementary.** A signed payment mandate and the person's passkey approval answer different questions. This is one to watch, not something the kit supports.

## Part 4: Limits of the kit and the conformance suite

The kit is a specification, a conformance suite and a guide. It checks and describes the gate. It does not run your service, your monitoring or your organisation. These are the places where the kit stops and your service starts, and the limits of its test tool.

### What the kit does not provide

| Limit | Why | What you do |
|---|---|---|
| The audit record covers the gate's own events. It has no sign-in, session, enrolment-code or token events, and no browser or device details | The kit records what the gate decides. Your identity system holds the rest | Use your own logs for these ([chapter 8](08-operations.md), steps 4 and 5) |
| No incident-response tooling or alert delivery. The only required alert is observe mode being turned on, and the conformance suite doesn't test that any alert fires | The kit doesn't ship monitoring | Build your own alerts, and test that they fire |
| Calls to the test-mode hooks aren't logged by the kit | The hooks are routes in your own service | Log hook requests yourself, and alert on any in production |
| Access control for the audit store, where it is kept, and how erasure requests fit with tamper-evident records | These depend on your law and infrastructure | Decide them with legal advice ([chapter 8](08-operations.md), step 6) |
| The example service keeps audit records in memory only | It exists to test the suite | Don't copy it for storage |
| The procedure for the accessible fallback route for critical actions (a branch, a phone call, a security key) | It depends on your organisation and your people | Design and audit your own ([chapter 5](05-approvers.md), step 9) |
| How to treat legitimate names in other scripts when blocking unusual characters | The scripts your users write in vary | Use the tuning guidance in [chapter 5](05-approvers.md), and test with real names |

### Limits of the conformance suite

- **Sign-in:** it supports a username and password form only.
- **Browser:** the passkey driver uses one browser engine. The other driver waits for a person.
- **Gated actions:** it expects actions over HTTP with JSON bodies.
- **Skipped tests count against a level.** A test whose input isn't configured is skipped. A few tests need extra configuration, such as an action that changes stored state, an external policy engine, or an action with a user-controlled value on the approval page.
- **Not covered by a live check:** the authorisation details schema, and the full bodies of the registration and approval endpoints.
- **Some requirements can't be tested from outside.** An append-only audit store and the retention period are checked by an assessor.

Chapter 7 explains how to read results with these limits in mind.

## Part 5: What is planned

### Releases

| Release | What is planned |
|---|---|
| **v1.0** (this release) | The specification, schemas, conformance suite, broken-service example, this guide, and the passkey approver |
| **v2.0** | The TypeScript reference SDK extracted from the prototype. The OIDC step-up approver, checked with two identity providers, which would move it from draft to stable. A minimal example service that passes Level 2 |
| **v3.0** | The CIBA approver (G3). The MCP profile and its tests, which make Level 3 possible. Web Bot Auth strict and Content-Digest (G7). A look at a gateway pattern for older systems |

### Candidates for future releases

These could close or narrow the limits above. None is scheduled, and none is a promise. A candidate has been looked at, and it may be built, changed or dropped when releases are planned. Adding a requirement to the specification needs an owner decision.

| Candidate | What it would close |
|---|---|
| Shared signals between systems (G6), and a Privacy Pass device signal as an input to detection (G9) | Cross-system revocation, and a device signal. See part 2 |
| Narrowing agent tokens with Rich Authorization Requests (G8) | A stolen token able to do less. See part 2 |
| Sign-in, session and enrolment-code events in the audit record | Incident questions that the kit's own records can't answer today |
| A conformance test that the required alert fires | Alerts that exist on paper but don't work |
| A recommendation to log calls to the test-mode hooks | Hook use in production going unseen |
| A sample fallback procedure and a reference rule for unusual characters, in the guide | Two decisions the kit now leaves entirely to you |

Plans change. The authoritative list is the kit's implementation plan and its changelog, and they will move on as the work does.

## Decisions to record

Write these down so a later assessor can see what you knew and chose.

1. **Which of the remaining risks you accept** in part 1, and for each, why.
2. **Whether you need `device` mode** for any action, and what the fallback is.
3. **Whether you rely on a payment provider's own controls,** and who checked that they are enough.
4. **Which of the limits in part 4 matter to you,** and what you built yourself to cover them.
5. **Which roadmap items would change your decision,** and who looks at the kit's releases to notice them.
6. **When you will review this chapter again,** such as at each new release.

Next, [chapter 10](10-appendices.md) has the requirement checklist, a glossary and a summary of the prototype's evidence.

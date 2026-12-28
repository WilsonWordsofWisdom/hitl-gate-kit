# 1. Overview

**Status:** Draft · **Version:** 0.1.0-draft · **Part of:** the HGK implementation guide

This guide helps you add a human approval step to the actions in your online service that can't be undone, and prove that it works. It goes with the HITL Gate Kit (HGK), a specification, a test suite and a prototype. HITL stands for "human in the loop": a person decides before the action runs. This chapter is a short introduction, then an executive summary, then a map of the kit. Later chapters go into detail.

## Executive summary

### The problem

Third-party AI agents, such as browser agents, assistants and tools that connect through the Model Context Protocol (MCP, the standard agents use to call a service's tools), now use online services on behalf of people. An agent can be manipulated, for example by text on a page it reads. It can go further than the person wanted. It can also hide the fact that it is an agent. Spotting agents is unreliable: in the prototype's live testing, behaviour-based detection did not catch a modern browser agent.

### How the control works

The control is a rule the server enforces: **an irreversible step (submit, pay, delete, change recovery details) can't complete unless the account holder personally approves exactly that step.**

When someone asks for such a step, the service doesn't run it. It creates a **ticket**: a single-use record of that one step, valid for at most 10 minutes. The account holder approves the ticket on a page the service controls, using something an agent can't produce, such as a passkey on their own phone. Only then can the requester retry the step and have it run. Detection of agents can make this rule stricter. It never makes it looser.

### What you get

- A **specification** in six parts that any technology stack can implement.
- A **conformance suite**: a test you point at your running service. It reports pass, fail or skip for each requirement, at a stated level.
- This **guide**: what to gate, how to integrate, how to roll out, test and operate.
- A **prototype** service that runs against the suite with no failures. It is evidence that the specification can be built. It still skips a few tests, so it does not yet claim a level.

### What you don't get

- It does not detect or block agents. Detection stays advisory.
- It does not replace your account system or identity provider. It uses yours.
- It does not protect actions you leave ungated.
- It does not stop a person approving something they shouldn't. It makes sure the approval is theirs and covers exactly what runs.
- It is version 0.1 and a draft. The passkey approver is complete. Two other approver types are drafts, and the prototype is the only real system that has run the suite. [Chapter 9](09-known-limitations.md) lists what is not yet covered.

### How to implement the kit

1. **Choose the actions to gate.** List your irreversible actions and decide which need approval, with a reason for each. The worksheet in [chapter 3](03-choosing-what-to-gate.md) walks you through it. Gate fewer actions than you are tempted to: every approval costs the person time.
2. **Build the gate.** Route every state-changing action through one enforcement point that decides, issues tickets and accepts approvals, and build the approval page. [Chapter 4](04-integration-patterns.md) describes the pattern. [Chapter 5](05-approvers.md) helps you choose how people approve.
3. **Prove it.** Run the conformance suite against your service until it passes at Level 1, the minimum for production. Aim for Level 2 (the recommended level), which adds audit records and defences against approval fatigue. [Chapter 7](07-testing.md) explains how to run the suite and how to read the report honestly.
4. **Roll out in stages.** Start in observe mode, which records what would have been gated without enforcing it, for a limited time. Tune, then switch on enforcement. [Chapter 6](06-rollout.md) gives the steps and what to tell your users.
5. **Operate it.** Keep the audit records, set up alerts and know what to do in an incident. [Chapter 8](08-operations.md) covers this.

## How the gate works

Every state-changing action passes through one place in your service, the **gate**. The gate looks the action up in a declared **policy** (a file listing each action and what to do for it) and decides `allow`, `gate` (approval needed) or `deny`. For `gate`, the exchange goes like this:

```mermaid
sequenceDiagram
    participant A as Requester (agent or session)
    participant G as Gate (your service)
    participant P as Account holder
    A->>G: The action, e.g. pay the fee
    G-->>A: 403 requires_human_approval, ticket_id, continue_url
    A->>P: Shows the link and waits
    P->>G: Opens the approval page and approves with a passkey
    G-->>A: Ticket state is now approved (status endpoint)
    A->>G: Same request again, with the HITL-Ticket header
    G->>G: Check the ticket, consume it, run the action (one unit)
    G-->>A: The action's normal response
```

Five properties make this hold, and the rest of the specification protects them. Each points to the requirement IDs that state it. An ID such as CORE-5 is explained under [Requirement IDs](#requirement-ids) below.

1. **One enforcement point.** No route, method, API version or tool reaches the service logic of a gated action without passing the gate (CORE-1).
2. **The server decides.** The decision comes from the policy, never from a header or value the requester sends, and an error means `gate`, not `allow` (CORE-2, CORE-3).
3. **The ticket covers exactly what runs.** It is bound to the user, the requester, the action, the resource and a hash (a fingerprint) of the request. It is single-use and short-lived (CORE-5 to CORE-9, CORE-17).
4. **Only the account holder approves,** with user verification (a fingerprint, face or PIN check on their device), on a page the service controls. No token or delegated authority can stand in for them (APR-1 to APR-4, APR-12).
5. **Only the requester redeems,** and the action runs on the approved values. If the stored data changed after approval, it does not run (CORE-10, CORE-11).

## Terms and abbreviations

| Term | Meaning |
|---|---|
| **HITL** | Human in the loop: a person decides before the action runs |
| **HGK** | HITL Gate Kit: this kit |
| **Agent** | Software acting for a person, usually driven by an AI model |
| **Requester** | Whoever asked for the action: a signed-in web session, or an application acting for a user |
| **Account holder** | The person who owns the account the action runs in. Only they can approve |
| **Gate** | The one place in your service every state-changing action passes through |
| **Gated action** | An action the policy says may need approval |
| **Critical action** | A gated action with stricter rules, such as changing recovery details or adding a passkey |
| **Ticket** | A single-use record of one pending approval, bound to one requester and one exact action |
| **Redeem** | Retry the action with an approved ticket so that it runs |
| **Approver** | The way a person approves, called a profile in the specification |
| **Passkey** | A sign-in credential stored on a person's device, unlocked by a fingerprint, face or PIN |
| **WebAuthn** | The web standard behind passkeys. It is the complete approver in version 0.1 |
| **OIDC step-up** | OpenID Connect step-up: asking your identity provider for a stronger sign-in before approving. A draft approver |
| **CIBA** | Client-Initiated Backchannel Authentication: the identity provider sends the approval request to the person's phone. A draft approver |
| **MCP** | Model Context Protocol: the standard agents use to call a service's tools |
| **Conformance suite** | The test, shipped as a Docker image, that checks a running service against the specification |
| **RFC** | Request for Comments: a numbered internet standard, such as RFC 2119. The specification cites the ones it relies on |

## What is in the kit

| Part | What it is | Where |
|---|---|---|
| Specification | Six parts: HGK-Core (the gate and tickets), HGK-Approver (how people approve), HGK-Policy (the policy format), HGK-Actor (evidence about who is acting), HGK-Audit (records) and HGK-Rollout (observe mode and rollout) | [`spec/`](../spec/index.md) |
| Schemas | JSON Schemas for the gated response, outcomes, ticket status, policy and audit record, and an OpenAPI 3.1 description of the endpoints | [`schemas/`](../schemas/README.md) |
| Conformance suite | A Docker image that tests a running service against the specification | [`conformance/`](../conformance/README.md) |
| Broken service | An example that deliberately fails, to show that the suite catches faults | [`examples/broken-service/`](../examples/broken-service) |
| This guide | How to choose, build, roll out, test and operate | `guide/` |

### Requirement IDs

Every requirement has an ID made of a prefix for the part it belongs to, and a number:

| Prefix | Part | Example |
|---|---|---|
| **CORE** | HGK-Core: the gate and tickets | CORE-1, one enforcement point |
| **APR** | HGK-Approver: how the person approves | APR-6, approve on a different device when an agent may be in the browser |
| **POL** | HGK-Policy: the policy format | POL-1, refuse a policy that loosens a rule at start-up |
| **ACT** | HGK-Actor: evidence about who is acting | ACT-1, requesters are unknown by default |
| **AUD** | HGK-Audit: audit records | AUD-1, a record for every event that matters |

The [requirement index](../spec/index.md) links each ID to its source, to the tests that check it and, where one applies, to the fault in the broken service that proves the tests catch it.

## Conformance levels

A service claims a level only if every requirement for it passes. Levels are cumulative.

| Level | What it adds | Typical use |
|---|---|---|
| **Level 1** | The gate, tickets, responses, policy checks, one complete approver and gated credential changes | The minimum for production |
| **Level 2** | Audit records, rate limits and observe-mode controls, limits on approval flooding and guessing, approval away from the requesting session when there is agent evidence, and attested authenticators for critical actions | Recommended |
| **Level 3** | Level 2, plus the MCP profile and protocol identity checks (planned for a later version) | Systems open to agent protocols |

An attested authenticator is a passkey device whose make and model the service can verify. The exact requirement lists are in the [requirement index](../spec/index.md). A level is a claim about what the suite proved on one run. Chapter 7 explains how to read a report honestly, including what skipped tests mean.

## Principles worth knowing before you start

- **The gate and the approver are the control.** They are specified and tested. Everything else supports them.
- **Detection is advisory.** The actor class (`human`, `declared_agent`, `suspected_agent` or `unknown`) can only make a decision stricter. Level 1 has to be safe when every requester is `unknown` (ACT-1).
- **Specification first.** The kit suits any stack. The suite checks behaviour over HTTP, not your code.
- **Proof over claims.** A suite that passes everything proves nothing, so the kit ships a service with known faults and requires the suite to catch each one.

## Who should read what

| You are | Start with | Then |
|---|---|---|
| System owner or product lead | The executive summary above, then chapter 3 | Chapters 2, 6 and 9 |
| Developer or integrator | Chapter 4 and the [specification](../spec/index.md) | Chapters 5 and 7 |
| Security assessor or auditor | Chapter 2 and the [requirement index](../spec/index.md) | Chapters 7, 8 and 10 |
| Tester | Chapter 7 | Chapters 2 and 10 |

## How to read the requirements

The specification uses the words MUST, SHOULD and MAY with the meanings given in RFC 2119 and RFC 8174, and only when they appear in capitals: MUST is a rule, SHOULD is a strong recommendation, and MAY is optional. This guide uses plain language and names the requirement ID a statement rests on. Where the guide gives advice that is not in the specification, it says so ("we recommend"), and it separates what has been tested from what has not.

## What this guide leaves out

- Your identity provider, account system and fraud tooling. The kit uses the ones you have.
- Payment-specific standards. They stay optional notes.
- Classifier weights. Each organisation tunes its own, or uses none.
- A hosted service. The kit runs in your environment and in your CI (continuous integration, the automated build and test pipeline).

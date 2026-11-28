# HGK-Actor: who is making the request

**Status:** Draft · **Version:** 0.1.0-draft · **Part of:** HITL Gate Kit (HGK) specification

HGK-Actor defines the actor classes the policy decides on (HGK-Policy) and the few rules that keep classification safe. It is **mostly informative**: detection is a signal, never the control. A service that classifies every requester as `unknown` can still meet Level 1, because the policy must gate `unknown` at least as strictly as any other class (POL-1).

Conventions, terms and levels are as in [HGK-Core](HGK-Core.md), sections 1 to 3; every requirement is traced in the [requirement index](index.md).

## 1. Actor classes

| Class | Meaning |
|---|---|
| `human` | Evidence suggests a person is acting directly (for example, a passkey sign-in and no agent signals). Never proof |
| `declared_agent` | The requester says, or a protocol proves, that it is an agent |
| `suspected_agent` | Behaviour or other signals suggest an agent that hasn't declared itself |
| `unknown` | No usable evidence. The default |

## 2. Requirements

### ACT-1: Unknown by default; requesters can't lower their class

**Level 1.** The gate MUST assign every request exactly one actor class. With no usable evidence, the class MUST be `unknown`. A value the requester supplies (a header, a parameter, a sign-in checkbox) MAY raise the class to `declared_agent`, but MUST NOT make it `human` or otherwise lower it.

- **Rationale:** a class the requester can choose is a permission the requester can choose. No evidence is not evidence of a human.
- **Source:** prototype controls A1, A3.
- **Tested by:** `actor.default-unknown`, `actor.claims-cannot-lower`.

### ACT-2: Evidence precedence

**Level 2.** When there is evidence, the gate MUST apply it in this order, the first match deciding the class:

1. **protocol identity:** a verified signature or token claim that the requester is an agent (Web Bot Auth, an MCP token's `act` claim, a verified Poppy session; profiles in v0.3) → `declared_agent`;
2. **self-declaration:** the requester says it is an agent → `declared_agent`;
3. **behaviour score:** signals over a threshold the service sets → `suspected_agent`;
4. **earlier evidence in the session** (ACT-3) → the earlier agent class;
5. **otherwise** → `human` only where the service has positive evidence it chooses to trust, else `unknown`.

- **Rationale:** stronger evidence must win over weaker, and a quiet request must not override a declaration.
- **Source:** prototype controls A1, A2.
- **Tested by:** `actor.precedence`.

### ACT-3: Escalate only within a session

**Level 2.** Once a session (or an OAuth client acting for a user) has shown agent evidence, every later request in it MUST keep at least that class. A request with no signals MUST NOT lower it. The class MAY return to a lower one only in a new session.

- **Rationale:** an agent can make some requests look human; the session's worst evidence is the safe basis for later decisions, and for "agent evidence" in HGK-Approver APR-6.
- **Source:** prototype control A2.
- **Tested by:** `actor.escalate-only`.

*Note:* "agent evidence", as used in HGK-Approver APR-6, means the request or its session is classed `declared_agent` or `suspected_agent`.

## 3. Signals (informative)

Behaviour signals include automation flags (`navigator.webdriver`), untrusted input events, no pointer movement before a click, very fast or very regular input timing, missing browser headers, agent tokens in the User-Agent, and a changed client context within a session.

**Warning:** in the prototype's live testing, behaviour signals scored 0 against a modern browser agent. The kit ships no weights as proven. Each organisation tunes its own, or uses none and relies on the policy gating `unknown`.

Classification SHOULD be recorded with each decision (HGK-Audit), including which rule decided and the version of any weights, so that tuning can be reviewed. Recorded evidence is minimised (HGK-Audit AUD-6).

## 4. References

- Web Bot Auth (IETF draft, HTTP message signatures for bots and agents).
- Model Context Protocol, authorization; RFC 8693 (`act` claim).

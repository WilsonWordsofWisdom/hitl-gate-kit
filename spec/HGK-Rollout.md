# HGK-Rollout: from observing to enforcing

**Status:** Informative · **Version:** 0.1.0-draft · **Part of:** HITL Gate Kit (HGK) specification

HGK-Rollout describes how a service turns the gate on without surprising its users. It is **informative**: it has no requirements of its own. The only normative rule for rollout is HGK-Core CORE-16, which bounds observe mode. The implementation guide expands each stage.

## 1. Stages

```mermaid
flowchart LR
  O[Observe<br/>at most 24 h at a time] --> T[Tune]
  T --> F[Freeze]
  F --> E[Enforce]
  T -- another observe window --> O
```

| Stage | What happens | Ends when |
|---|---|---|
| **Observe** | The gate decides and records every decision, but `gate` decisions are not enforced; `deny` stays enforced. Critical actions and credential management are never observed (CORE-16). Users see an announcement | The end time passes (at most 24 hours ahead); enforcement resumes by itself |
| **Tune** | Review the observe records: which actions were gated, how requesters were classed, false alarms. Adjust the policy and any classifier weights | The policy and weights look right |
| **Freeze** | Fix the policy version and weights; record them | Recorded |
| **Enforce** | The gate enforces every decision | – |

A service MAY run several observe windows, each with its own end time, with tuning between them. Each window is announced, audited and alerted (CORE-16, HGK-Audit).

## 2. Reporting detection rates

Detection rates (how often agents were classed as agents) SHOULD be reported only for a frozen policy and weights version, measured after the freeze. Rates measured while tuning describe the tuning data, not the service.

## 3. Telling users

- **Before observe:** what is changing, why, and when enforcement starts.
- **During observe:** the banner described in the [design document](../docs/design.md), section 3, with the date and time enforcement starts.
- **At enforce:** what people will now be asked to approve, and how to add a passkey if they haven't (HGK-Approver APR-5).

# 8. Operations

**Status:** Draft · **Version:** 1.0.0

This chapter covers running the gate after it is switched on: what to record, what to watch, what to do when something looks wrong, and how to keep personal data safe. It is for the people who run the service day to day, for security staff, and for the owner who answers for it. It assumes you have tested the gate with the conformance suite ([chapter 7](07-testing.md)) and finished the rollout ([chapter 6](06-rollout.md)).

A gate is only as good as your ability to see what it is doing. Every approval, refusal and failed attempt is a signal. This chapter is about reading those signals, and acting on them. It is organised as six steps:

1. **Decide what you record.**
2. **Protect the records.**
3. **Set up alerts.**
4. **Check the gate regularly.**
5. **Respond to incidents.**
6. **Protect personal data.**

## Which rules apply at which level

The kit's audit requirements (HGK-Audit, AUD-1 to AUD-6) all apply at Level 2. At Level 1 the kit sets no audit rules, but without records you can't investigate anything, so we recommend following them. The alerts in this chapter are recommendations, except for one: turning on observe mode must raise an alert (CORE-16).

| Step | Requirements | Level 1 | Level 2 |
|---|---|---|---|
| 1. What you record | AUD-1, AUD-2 | Recommended | **Required** |
| 2. Protect the records | AUD-3, AUD-4, AUD-5 | Recommended | **Required** |
| 3. Alerts | HGK-Audit section 3 (informative), CORE-16, APR-7, APR-9 | Recommended. Notices to the account holder of passkey changes are required (APR-9) | **An alert when observe mode is turned on is required.** The rest are recommended |
| 4. Regular checks | None | Recommended | Recommended |
| 5. Incidents | None | Recommended | Recommended |
| 6. Personal data | AUD-3, AUD-6 | Recommended | **Required:** minimised evidence and a documented retention period |

## Step 1: Decide what you record

**Level:** recommended at Level 1. Required at Level 2 (AUD-1, AUD-2).

At Level 2 the gate writes an audit record for each of these events (AUD-1):

- every decision on a state-changing action (`allow`, `gate` or `deny`), including decisions made in observe mode;
- every ticket change: created, superseded, approved, rejected (with its reason), expired and consumed;
- every approval attempt, successful or refused, and every decline;
- every redemption attempt and its result, including the reason for a refusal;
- every `rate_limited` response;
- observe mode being turned on or off;
- an approver credential being added or removed, and recovery details being changed;
- the policy being loaded, with its version.

Each record has the same fields: the time, the event, the route, the action, the resource, the account, an opaque ID for the requester, the actor class and the rule that decided it, the decision, the policy version, the ticket, the outcome and a reason. The full list, and the JSON Schema for a record, are in the HGK-Audit specification ([spec/HGK-Audit.md](../spec/HGK-Audit.md)).

**What records must never contain** (AUD-2): passwords, session tokens, bearer or refresh tokens, cookies, enrolment codes, approval assertions or challenges, private keys, or a ticket header other than the ticket ID. Audit stores are widely read and kept for a long time, so a secret placed in one outlives its purpose. Build the record from a fixed list of fields, and never from a copy of the request.

## Step 2: Protect the records

**Level:** recommended at Level 1. Required at Level 2 (AUD-3, AUD-4, AUD-5).

An attacker who can change the audit trail can hide an approval they got by deception. Three rules protect it.

**Network addresses are stored only as keyed hashes** (AUD-3). A plain hash of an address can be reversed, because there are so few addresses to try. Use a keyed hash (HMAC), keep the key somewhere other than the records, rotate it on a schedule you set (recommended: at most every 90 days), and name the key used in each record. Rotation also limits how long records can be linked to each other.

**Records show tampering** (AUD-4). You can do this in one of two ways, and declare which you use:

- **Chained records.** Each record carries the hash of the one before it, so a changed, removed or reordered record breaks the chain. The suite can check this. Choose it if you can't use an append-only store.
- **An append-only store.** The records go to a place the service itself can't change or delete, such as write-once storage, or a log service where the service's credentials can only add. An assessor reviews the store's configuration, because the suite can't see it.

**A failed audit write stops the action** (AUD-5). If the record for a `gate` decision, an approval or a redemption can't be written, the gate must not run the action or approve the ticket. It answers as for any error. This is deliberate: an action that runs without its record is exactly the one an attacker would want unrecorded. It also means your audit store is part of your availability. Monitor it, and treat its failure as an incident (step 5).

## Step 3: Set up alerts

**Level:** recommended at Level 1. At Level 2, an alert when observe mode is turned on is required (CORE-16). The rest are recommended.

Records you never read don't protect anyone. The specification suggests feeding the audit trail into alerts for these events:

| Event | Why it matters | Requirement |
|---|---|---|
| Observe mode turned on | It turns enforcement off for non-critical actions | An alert is **required** at Level 2 (CORE-16) |
| A decline | Someone refused an approval they didn't expect. It may be a sign of an attack | Recommended (APR-7) |
| A credential added or removed | A common first step in taking over an account | Recommended. The account holder must also be told (APR-9) |
| A burst of `rate_limited`, `too_many_attempts` or `payload_mismatch` for one account | A flood, a guessing attempt, or an agent trying to change an approved request | Recommended |
| An audit write failure | The gate is blocking actions, and a record is missing | Recommended (AUD-5) |

Two further alerts follow from this guide and are not kit rules:

- **The policy changed.** Every policy version should be a deliberate change. An unexpected new version is a sign that something outside your process has changed the rules.
- **A test-mode hook was reached in production.** The test-mode hooks must be off in production (chapter 7). Any request that reaches one is worth an alert. The kit doesn't log calls to the hooks, so this needs your own request logging.

Decide for each alert who receives it, how fast they must act, and what they do. The thresholds (how many failed attempts is a "burst") depend on your normal traffic. Start with a number you can explain, and tune it with real data, as you did for the policy in chapter 6.

## Step 4: Check the gate regularly

**Level:** recommended at every level. The kit has no requirement for it.

Alerts catch events. Regular checks catch drift. On a schedule that suits you, such as weekly, look at:

| Question | What an unexpected answer may mean |
|---|---|
| How many approvals were requested, approved, declined and expired? | A rising decline rate may mean unwanted requests. A rising expiry rate may mean people can't find or finish the approval |
| How long do people take to approve? | A long time suggests the approval page, or its links, are hard to use |
| How many tickets were approved and never redeemed? | The requester isn't resuming. Agents may be failing to complete tasks |
| Which actions are gated most often? | A very busy action may need a different design (chapter 3, step 5) |
| Is observe mode off, and was it off the whole time? | If it is on without a recorded window, someone has bypassed the rules |
| Which policy version is running? | It should match your record of the frozen version (chapter 6, step 4) |
| Are all audit writes succeeding, and is the chain intact (if you chain)? | Gaps or breaks need investigation |
| Who was issued enrolment codes, and were they used? (from your own enrolment tooling: the kit's audit records don't include code issue or use) | Unused codes should expire. An unexpected one is a warning |
| Are the keys on schedule (the audit address key, test keys)? | Overdue rotation weakens what the key protects |

Also repeat these on a calendar:

- **Run the conformance suite** on every release and on a schedule (chapter 7).
- **Review the gated list** when you add features (chapter 3). A new route is a new action.
- **Review your fallback routes** for people who can't use a passkey, and who runs them (chapter 5, step 9).
- **Check that recovery routes are still covered,** after any change to sign-in or password reset (chapter 2, threat 7).

## Step 5: Respond to incidents

**Level:** recommended at every level. The kit has no requirement for it, and these are guidelines to adapt to your own incident process.

The kit gives you the records and the controls. Ending sessions, revoking tokens, contacting people and deciding whom to notify are yours, and they depend on your own identity and support systems. The kit's audit records hold no sign-in, session, token or device details, so some signs below come from your own logs, and the table says where.

Agree the first steps before you need them. The table below covers the situations that this kit makes most likely. For each, the first response is to contain the problem without turning the gate off.

| Situation | Signs in the records | First steps |
|---|---|---|
| **An approval storm** | Many tickets for one account, many declines, `rate_limited`, superseded tickets, the pending cap reached | Find the requester (the session or the client). Stop it: end the session, or revoke the client's token. Tell the account holder, and tell them to decline anything they did not start. Don't raise the limits. Review whether any approval in the storm was given, and whether it ran |
| **A suspected handover** (an agent working in the person's own browser) | An approval from the session that made the request is refused, where that rule applies (chapter 5, step 6). From your own sign-in logs: approvals soon after the person signed in, or a sign-in from an unfamiliar browser or place. From the audit timestamps: rapid steps with no pauses | Contact the person. End their sessions and require a fresh sign-in. Review the approvals in that period. Consider `device` mode for the affected actions (chapter 5, step 6). Record what was seen |
| **A credential change the person didn't make** | The person reports that a passkey or recovery change notice wasn't theirs | Treat the account as taken over. Remove the new credential. Reset recovery details, with out-of-band proof (chapter 5, step 4). The cooling-off period holds a new credential back from approving, so check whether it was used. Review every approval since the change |
| **A stolen or passed-through token** | Redemption refusals (`wrong_session`). Requests from unexpected places for a client | Revoke the token and the client's credentials. Check which tickets it created. Where you can, move to sender-constrained tokens (chapter 2, threat 4) |
| **Observe mode on when it shouldn't be** | The alert, or a decision recorded as observed outside any planned window | Find who or what set it, and end it. It must have an end time, so check why that didn't work. Review everything that ran while it was on (chapter 6) |
| **The audit store is failing** | Audit write failures, and the gate refusing gated actions | Restore the store. Don't bypass the gate and don't turn off audit writing to make actions work. Tell users that approvals are unavailable |
| **A repeated payload mismatch** | `payload_mismatch` for one requester | An agent or script is changing a request after approval. Contact the owner of the client. Check whether the stored data changed for a legitimate reason |

For each incident, keep a short record: what was seen, when, what you did and why, who was told, and what you changed afterwards. If an attack succeeded, add a test for it to your own pipeline so that it can't come back (chapter 7). If the attack was a new way round the gate, consider telling the kit's maintainers (see `SECURITY.md`).

**Telling people.** Say plainly what happened, what it means for them, and what they should do. Don't blame them. If the incident involves personal data, your legal duties may start a clock. Know who decides that before you need to.

## Step 6: Protect personal data

**Level:** recommended at Level 1. At Level 2, minimised evidence and a documented retention period are required (AUD-6), and network addresses are stored as keyed hashes (AUD-3).

Audit records describe what people did, so they are personal data. The kit's rules reduce what you keep and how long. They are not a substitute for a decision about your legal duties, which depend on where you and your users are. This guide doesn't give legal advice.

What the kit does:

- **Keeps less.** The `evidence` field holds only what explains the classification: which signals fired and their scores, the deciding rule, and the weights version. It never holds raw behaviour data such as keystroke timings or pointer traces (AUD-6).
- **Hides network addresses** behind a keyed hash with a rotating key (AUD-3).
- **Keeps secrets out** of the records altogether (AUD-2).
- **Asks you to set a retention period,** and to document it (AUD-6). The kit doesn't say how long. An assessor checks that you set one.

What you decide:

- **Retention.** How long you keep records, balanced between what an investigation needs and what the law and your users expect. Delete them when the period ends.
- **Who can read them.** Limit it to people who need it, and record access.
- **Where they are kept,** and whether they leave the country.
- **How you answer a request from a person to see or delete their data.** Audit trails that are tamper-evident can't be edited. A practical approach is to keep identifying details out of the records, so that an account is only an opaque ID, and to handle a deletion request by removing the link between the ID and the person. This is our suggestion, so check it against your own obligations.
- **Test data.** The test-mode audit export, and the suite's reports, hold records from your test environment. Keep them out of production and out of public repositories.

The kit stops at the record rules above. Access control for the audit store, where it is kept, deletion requests and your legal duties are yours to decide and to document.

What the approval summary shows (the amount and the recipient, for example) is the person's own data, shown to them. Keep it out of the records unless you have a reason, and never put it in messages to the requester (chapter 4).

## Decisions to record

Write these down in your own operations plan. An assessor will ask for them, and you will need them the first time something goes wrong.

1. **Level you operate at,** and so whether audit records are required.
2. **How you make records tamper-evident:** a chain, or an append-only store.
3. **Where the address key is kept,** and the rotation schedule.
4. **Who gets each alert,** how fast they must act, and what the thresholds are.
5. **The schedule for regular checks,** and who does them.
6. **Your incident process** for the situations in step 5, and who decides when to tell users or the authorities.
7. **Retention period,** access to records, and how you handle requests about personal data.

Next, [chapter 9](09-known-limitations.md) lists what the kit does not yet cover.

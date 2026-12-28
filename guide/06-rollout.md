# 6. Rollout

**Status:** Draft · **Version:** 1.0.0

This chapter shows how to turn the gate on without surprising the people who use your service. It is for the system owner and the team running the service. A gate that is switched on all at once will block things people did yesterday, and people will ask for it to be switched off. Rolling out in stages lets you find that out while nothing is blocked.

Test the gate with the conformance suite before you start ([chapter 7](07-testing.md)). Testing comes after this chapter in the guide, but in practice the rollout begins only once the suite passes in a test environment.

The stages are observe, tune, freeze and enforce. This chapter is organised as six steps, in the order you do them:

1. **Check you are ready,** before anything is switched on.
2. **Observe,** with an end time, so the gate records what it would have done.
3. **Tune,** by reading what was recorded and fixing the policy.
4. **Freeze,** so you know exactly what you are enforcing.
5. **Enforce,** and watch the first days.
6. **Tell your users,** at each stage.

```mermaid
flowchart LR
  R[Ready] --> O[Observe<br/>at most 24 h at a time]
  O --> T[Tune]
  T -- another window --> O
  T --> F[Freeze]
  F --> E[Enforce]
```

## Which rules apply at which level

Observe mode is optional. A service doesn't have to offer it. The kit's rule is about how it is done if you do (CORE-16), and that rule applies at Level 2. At Level 1 the kit sets no rules for observe mode, but we recommend you follow the same ones. The audit records that this chapter reads are also a Level 2 requirement (AUD-1 to AUD-6). Without them you have less to tune from.

| Step | Requirement | Level 1 | Level 2 |
|---|---|---|---|
| 1. Check you are ready | None | Recommended | Recommended |
| 2. Observe | CORE-16 | Optional. Follow the same rules if you use it | **Required if you offer observe mode** |
| 3. Tune | AUD-1 (audit records) | Recommended | **Required** |
| 4. Freeze | HGK-Rollout (informative) | Recommended | Recommended |
| 5. Enforce | The whole gate | Required | Required |
| 6. Tell your users | CORE-16 item 6 (announce observe mode), APR-9 (notices) | Recommended | **Required for observe mode** |

## Step 1: Check you are ready

**Level:** not required by the kit at any level. Recommended before you start, because the later steps depend on it.

Before you turn on observe mode, check that:

- **The gated list is written** and every state-changing route is on it ([chapter 3](03-choosing-what-to-gate.md)).
- **The gate and the tickets work** in a test environment, and the conformance suite passes there ([chapter 7](07-testing.md)).
- **The approval page works,** including for people who can't use a passkey ([chapter 5](05-approvers.md)).
- **People can enrol.** Critical actions and credential management are never observed (CORE-16 item 4), so they are enforced from the first minute. People who have no passkey, or no attested one where you require it, can't do those actions until they enrol. Issue enrolment codes and open enrolment before you start.
- **Your audit records and alerts are working** ([chapter 8](08-operations.md)). Tuning reads them.
- **Someone owns the rollout,** with a date for enforcement, and a person who decides on tuning changes.

## Step 2: Observe

**Level:** optional at every level. If you offer observe mode, the CORE-16 rules are required at Level 2 and recommended at Level 1.

In observe mode the gate decides as usual and writes the decision to the audit trail, but a `gate` decision does not stop the action. A `deny` is still enforced. It lets you see the effect of the policy on real use, before it blocks anyone.

The rules for switching it on (CORE-16) are strict on purpose, because observe mode turns enforcement off, so the switch itself would be an easy bypass:

1. **Two settings are needed:** the mode itself, and an end time no more than 24 hours ahead.
2. **Only an administrator can set it,** through configuration or a deployment. A request to the service can never turn it on.
3. **It ends by itself** at the end time, without a restart or a deployment.
4. **It never covers critical actions,** or the management of approver credentials and recovery. Those stay enforced.
5. **Turning it on is recorded in the audit trail and raises an alert.**
6. **Signed-in people are told while it is on** (step 6).

A few practical points:

- **One window is at most 24 hours.** If the cycle of your service is longer than a day, such as month-end payments or a weekly report, run several windows, with tuning between them. Each one is announced, audited and alerted.
- **Plan windows around the days that matter,** not just a convenient weekday.
- **Don't extend a window by editing the end time.** Set a new one on purpose, so that each window is a recorded decision.
- **A window left on by mistake is the main risk** (chapter 2, threat 8). The automatic end is the protection, so check that your deployment really ends it, and that the alert reaches someone who looks at it.

## Step 3: Tune

**Level:** recommended at Level 1. At Level 2 the audit records you tune from are required (AUD-1).

Tuning means reading what the gate recorded and changing the policy, so that the right actions are gated and the approvals are not a burden. Look at these things.

| Question | Where to look | What to do about it |
|---|---|---|
| Which actions were gated, and how often? | Decisions in the audit records | If an action is gated hundreds of times a day, people will click through. Reconsider it, or gate the final step of the task and not each part ([chapter 3](03-choosing-what-to-gate.md), step 5) |
| Is anything gated that you expected to be open, or the other way round? | Compare the records with your worksheet | Fix the policy, or fix the worksheet if your intent changed |
| How were requesters classed? | The actor class on each decision | Most will be `unknown` if you have no detection. That is expected, and the policy must hold anyway ([chapter 3](03-choosing-what-to-gate.md)) |
| Did any route skip the gate? | Actions that ran with no decision recorded | Find the route and put it behind the gate (chapter 4) |
| How many approvals would each person have been asked for? | Gated decisions per user per day | If the number is high, approvals will become habit (chapter 2, threat 6). Cut the list |
| Were there false alarms? | Cases the gate would have stopped that were harmless | Adjust the policy for that action, not the gate |

Each time you change the policy, increase its `version`. Every ticket records the version it was created under (APR-11), so the audit trail shows which rules applied.

When you have changed something, run another observe window to see the effect. Stop when a window shows nothing you want to change.

If you use any detection, such as behaviour signals, only use it to make decisions stricter ([chapter 3](03-choosing-what-to-gate.md)). Weights you set while tuning are part of what you freeze next.

## Step 4: Freeze

**Level:** recommended at every level. The kit has no numbered requirement for it; the informative HGK-Rollout part describes it.

Freezing means fixing the exact configuration you will enforce, and recording it:

- the policy file and its `version`,
- any detection weights, if you use them,
- the settings from chapter 5 (pending cap, cool-down, cooling-off period, and so on),
- the date and who approved it.

Keep this record with your worksheet. It lets an assessor, or you in six months, see what was in force on a given day.

If you report detection rates (how often agents were classed as agents), report them only for a frozen policy and weights, measured after the freeze. Rates measured while you were tuning describe the tuning data, not your service.

The gate loads the policy at start-up and doesn't change it while running (HGK-Policy), so freezing in practice means deploying that version.

## Step 5: Enforce

**Level:** required at Level 1 and above. Every requirement in the kit assumes the gate enforces its decisions.

Switch observe mode off, or let the last window end, and deploy the frozen version. Then:

1. **Check it works.** Run the conformance suite against the live configuration, or at least against a staging copy with the same configuration. Check that observe mode is really off.
2. **Watch the first days closely.** Read the audit records and alerts each day: approval volume, declines, rate-limited requests, refused approvals and support requests.
3. **Have a plan for problems.** If enforcement causes real harm, such as people unable to complete a common task, the safe response is to change the policy and deploy a new version, or to start a new, announced observe window for the non-critical actions. Don't disable the gate and don't turn off the audit trail. Each observe window is limited to 24 hours and is recorded, so the plan has to include a way to fix the cause in that time.
4. **Keep running the suite** after every release (chapter 7), because a new route or a changed setting can quietly undo the gate.

## Step 6: Tell your users

**Level:** recommended at Level 1. At Level 2, announcing observe mode to signed-in people is required (CORE-16 item 6); the rest is advice. Notices of passkey changes are required at Level 1 (APR-9).

People should never first meet the gate as an unexplained error. Say these things at these times.

| When | What to say | How |
|---|---|---|
| **Before observe** | What is changing and why. That you are adding a confirmation step for actions that can't be undone. When enforcement starts. What they need to do before then, such as add a passkey | Email, in-product notice, support page |
| **During observe** | That the approval checks are being trialled, that nothing is blocked yet, and the date and time they start | A banner on every page for signed-in people, which goes when the window ends. The kit's design document describes it |
| **At enforcement** | Which actions now need approval, how to approve, and where to get help. Include people who can't use a passkey | Email, in-product notice, help page |
| **Afterwards** | Changes to the policy that affect them, and how to report a problem | Release notes, support page |

Keep the wording plain and the same everywhere:

- Say what the person gets: a confirmation step that stops mistakes and stops other people acting for them.
- Say what they'll be asked to do, in one sentence.
- Don't blame them, and don't suggest the step is because of agents specifically. It applies to everyone.
- Say how to get help, and how to enrol a passkey if they don't have one.

Notices about credential changes are a separate thing, and are required at Level 1: the account holder is told whenever a passkey is added or removed (APR-9, chapter 5).

## What goes wrong

| Problem | Why it happens | Prevention |
|---|---|---|
| Observe mode left on | The end time is set far ahead, or the automatic end isn't working | The 24-hour limit and automatic end are in the rules. Test them (`modes.observe-controls`), and alert on the switch |
| Critical actions blocked on day one | They are never observed (CORE-16), and people haven't enrolled | Enrol people in step 1 |
| People click through approvals | Too many things are gated | Tune the list in step 3 |
| Support is flooded at enforcement | Users weren't told, or couldn't enrol | Step 6, and a trained support team |
| A route skips the gate in production | A new route was added after testing | Run the suite in your pipeline, and re-check the route list |
| You can't show what was enforced | The configuration wasn't recorded | Freeze and record it in step 4 |

## Decisions to record

Write these down before you switch observe mode on. They say who does what, and when.

1. **Who owns the rollout,** and the date for enforcement.
2. **Whether you offer observe mode,** and if so, how many windows and on which days.
3. **Who can switch it on,** and who gets the alert.
4. **What you will measure while tuning,** and what counts as "nothing left to change".
5. **How you record the frozen configuration.**
6. **How you tell users,** at each stage, and who answers their questions.
7. **How you respond if enforcement causes harm,** within the rules of observe mode.

Next, [chapter 7](07-testing.md) shows how to test the gate, before and after rollout.

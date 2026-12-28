# 3. Choosing what to gate

**Status:** Draft · **Version:** 1.0.0

This chapter helps a system owner decide which actions in their service need a person's approval, and write that decision down as a policy. It ends with a worksheet you can copy. The result is a list of gated actions with a reason for each, which later chapters build on. 

## The rule of thumb

Gate an action when a mistake cannot be put right, or when the person would be unhappy to find it had happened without being asked. In practice, that means actions that:

- **move money or create a debt or a legal commitment** (pay, buy, sign, submit a filing);
- **destroy or overwrite data** that can't be restored (delete, close an account, overwrite a record);
- **send something to other people or outside systems** that can't be recalled (send a message, share a document, email an export);
- **change who controls the account** (add or remove a sign-in method or approval credential, change recovery details, grant access to someone else).

Everything else, such as reading, searching, drafting and saving a draft, can usually run without approval.

## Why detection must not be the gate

You might think the service could gate only the actions taken by an agent. This is the choice most likely to defeat the whole kit, so it is worth a short explanation.

The kit sorts each requester into one of four classes: `human`, `declared_agent`, `suspected_agent` and `unknown`. The class comes from evidence, such as a header the client sends, a token that says it was delegated, or behaviour. All of that evidence can be missing or forged. An agent can say it is a human, or say nothing. Behaviour detection gets it wrong in both directions, and the prototype's live testing found that it missed a modern browser agent. So:

- **`unknown` is the default.** A requester you can't classify is `unknown`, and a requester can't lower its own class (ACT-1).
- **Level 1 has to be safe when every requester is `unknown`.** In other words, the gate must hold even if detection finds nothing.
- **Detection can only make a decision stricter, never looser.** A policy that gives a class a looser decision than `unknown` is refused when the service starts (POL-1, POL-2, ACT-2, ACT-3).

The practical result: write the policy as if you will never detect anything. Gate the action for every class, including `human`. A real person who signs in and pays an invoice sees one extra confirmation. That is the price of a gate that does not depend on guessing who is on the other end. You can then use detection to be stricter for some classes, for example `deny` for `suspected_agent` on an action you never want an agent to do.

## The worksheet

Do this once per service, with someone who knows the product and someone who knows the security needs. It usually takes an afternoon.

### Step 1: List every action that changes state

Go through your routes, API endpoints, background jobs and admin tools. List each one that creates, changes or deletes anything, or causes an effect outside your service (sends an email, calls a payment provider). Give each a short stable name such as `pay_invoice`. This name is used in the policy, the audit records and the tests.

List the actions that only read data separately. These go under `read_only` and are not gated.

Two things catch people out:

- **A read that has an outside effect is a state-changing action.** An "export my data and email it" button is a read in your code and a send in effect. List it as an action. This is our advice, not a rule in the specification, which covers state-changing actions.
- **One action can have several routes.** The same deletion may be reachable through a web page, a public API and a mobile endpoint. The gate needs to sit in front of all of them (CORE-1), and the conformance suite checks that no route skips it.

### Step 2: Ask five questions of each action

| # | Question | If yes |
|---|---|---|
| 1 | Can the person undo it in a few seconds, without help? | If **no**, gate it |
| 2 | Does it move money, create a debt or make a legal commitment? | Gate it, and consider `critical` |
| 3 | Does it send something to other people or systems that can't be recalled? | Gate it |
| 4 | Does it change who can sign in, approve or recover the account? | Gate it, and it is `critical` (below) |
| 5 | Would the person be upset to find it had happened without being asked? | Gate it |

If every answer is "easy to undo, no money, no outside effect, no credentials, no surprise", leave the action ungated and write down why.

### Step 3: Mark the critical ones

A **critical** action is one where, if the gate itself fails (for example the policy can't be read), the answer is `deny` and not `gate`, and where observe mode never applies (CORE-3, CORE-16). It is also the group that needs an attested authenticator at Level 2 (APR-8).

Three actions are critical in every service, whatever you call them in your own code (HGK-Policy section 1.2):

| Reserved name | Covers |
|---|---|
| `approver_credential_add` | Adding an approver credential after the first |
| `approver_credential_remove` | Removing an approver credential |
| `recovery_change` | Changing recovery email, phone or recovery codes |

The start-up check refuses a policy that leaves any of these out or marks them `allow` (POL-1). Add your own critical actions with the same test: if a single wrong run would be serious and not recoverable, mark it critical. Keep the list short, because critical actions need stronger approval hardware at Level 2 (chapter 5) and some people can't meet that.

### Step 4: Choose a decision for each class

For each gated action, set one decision for each class: `allow`, `gate` or `deny`. Start with `gate` for all four classes. Then ask whether any class should be stricter:

| Decision | Use it when |
|---|---|
| `gate` | The default. A person approves each time |
| `deny` | The action should never be taken by this class. A reasonable choice for `suspected_agent` and `declared_agent` on credential and recovery changes |
| `allow` | Only for the actions you decided not to gate, and the same for every class |

Never give a class `allow` on an action another class has to gate. `unknown` is the floor, and a policy that goes below it won't start (POL-1).

### Step 5: Don't gate too much

Every approval costs the person some attention. If they are asked to approve a dozen things an hour, they will start approving without reading, and the gate becomes a click-through. This is the same behaviour an attacker aims for in approval fatigue (chapter 2, threat 6).

- Gate the few actions that matter, not every write.
- Let drafts, saves, edits and previews run freely, and gate the step that makes them final.
- Where several small actions form one task, gate the final step that commits it.
- Use `observe` mode while you tune the list (chapter 6). It records what would have been gated without blocking anyone, and ends by itself.

### Step 6: Write the result down

Record, for each action: its name, the answers to the five questions, whether it is critical, the decision for each class, and the reason in one sentence. The reasons are what you show an assessor or a new colleague, and what you check when the product changes. Use the [worksheet template](templates/gating-worksheet.md) for this.

## Worksheet template

The steps above are laid out as a fill-in form in [templates/gating-worksheet.md](templates/gating-worksheet.md). Copy that file into your own repository, for example `docs/hgk-gating-worksheet.md`, and fill it in. It has a table for read-only actions, a table for state-changing actions with the five questions, a table for the decision per class, and a final checklist. The three reserved actions are already filled in.

Keep the completed worksheet with your service and update it whenever you add or change an action. The policy file your gate loads at start-up is then written from it (the format is in [HGK-Policy](../spec/HGK-Policy.md), section 1.3). Where the policy file lives depends on your service, because the kit doesn't prescribe a location.

## Worked example

A fictional invoicing service lists these actions.

| Action | Decision | Critical | Reason |
|---|---|---|---|
| `create_draft` | allow for all classes | No | Reversible, nothing leaves the service |
| `edit_draft` | allow for all classes | No | Same |
| `send_invoice` | gate for all classes | No | Goes to a customer and can't be recalled |
| `pay_invoice` | gate for all classes | Yes | Moves money |
| `delete_payee` | gate for `human`, `declared_agent` and `unknown`; deny for `suspected_agent` | No | Loses data and payment history |
| `export_all_invoices_by_email` | gate for all classes | No | A read that sends data out, so treated as a state-changing action |
| `approver_credential_add` | gate for `human` and `unknown`; deny for agents | Yes | Reserved |
| `approver_credential_remove` | same | Yes | Reserved |
| `recovery_change` | same | Yes | Reserved |
| `list_invoices`, `get_invoice` | read only | n/a | No state change |

In the policy file this becomes the shape in the specification's example ([HGK-Policy section 1.3](../spec/HGK-Policy.md)). Most of the gated actions here are rare ones: paying, sending, deleting and changing credentials. The everyday work of drafting and editing is not gated. If your own list gates most of what people do all day, go back to step 5.

## Common mistakes

- **Gating only for suspected agents.** The gate then does nothing against the agents that matter most, the ones you didn't spot.
- **Leaving out the credential and recovery routes.** An agent that can add its own approver doesn't need to defeat the gate (chapter 2, threat 7).
- **Missing a second route.** The "delete" button is gated, and the same deletion is available through a bulk-edit endpoint that isn't.
- **Gating by endpoint name only.** If the same endpoint does a harmless thing or a serious one depending on its input, decide by what it does, and gate the serious case.
- **Letting the list drift.** A feature added next quarter is an action nobody put on the list. Unlisted actions are denied by default (CORE-2), so a new action fails visibly until someone makes a decision. That is intended. Don't "fix" it by allowing it without thinking.

## What you have at the end

- A list of every state-changing action, and the read-only actions.
- A decision for each of the four classes, with a reason.
- The critical actions marked, including the three reserved ones.
- A policy file that passes the start-up check.

Next, [chapter 4](04-integration-patterns.md) shows how to put the gate in front of these actions.

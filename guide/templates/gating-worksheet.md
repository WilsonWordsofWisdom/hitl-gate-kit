# Gating worksheet

Copy this file into your own repository (for example `docs/hgk-gating-worksheet.md`) and fill it in. It goes with [chapter 3 of the HGK implementation guide](../03-choosing-what-to-gate.md), which explains each step. Keep it with your service, and update it whenever you add or change an action.

| | |
|---|---|
| Service | |
| Completed by | |
| Date | |
| Policy `version` it produced | |

## Step 1: Read-only actions

Actions that don't change state and have no effect outside your service. These go under `read_only` in the policy and are not gated.

| Action name | Routes (web, API, other) | Note |
|---|---|---|
| | | |

## Step 2: State-changing actions

One row per action. Answer the five questions with yes or no:

- **Q1** Can the person undo it in seconds, without help?
- **Q2** Does it move money, create a debt or make a legal commitment?
- **Q3** Does it send something out that can't be recalled?
- **Q4** Does it change who can sign in, approve or recover the account?
- **Q5** Would the person be upset to find it had happened without being asked?

Gate the action if Q1 is no, or any of Q2 to Q5 is yes. If you leave an action ungated, say why in the last column.

| Action name | Routes (web, API, other) | Q1 | Q2 | Q3 | Q4 | Q5 | Gate? | Critical? | Reason |
|---|---|---|---|---|---|---|---|---|---|
| `approver_credential_add` | | no | no | no | yes | yes | yes | yes | Reserved action |
| `approver_credential_remove` | | no | no | no | yes | yes | yes | yes | Reserved action |
| `recovery_change` | | no | no | no | yes | yes | yes | yes | Reserved action |
| | | | | | | | | | |

The three reserved actions must always be in the policy and must be critical (HGK-Policy section 1.2). Rename them in the first column only if your policy uses these names.

## Step 3: Decision for each requester class

For every row in step 2, choose `allow`, `gate` or `deny` for each class. Start with `gate` for all four. Use `deny` where a class should never do the action. Don't give any class a looser decision than `unknown`.

| Action name | human | declared_agent | suspected_agent | unknown |
|---|---|---|---|---|
| `approver_credential_add` | gate | deny | deny | gate |
| `approver_credential_remove` | gate | deny | deny | gate |
| `recovery_change` | gate | deny | deny | gate |
| | | | | |

## Step 4: Check before you finish

- [ ] Every state-changing route in the service is on a row above, including admin tools, background jobs and mobile endpoints.
- [ ] Reads that send data out (such as "email me an export") are listed as actions in step 2.
- [ ] The three reserved actions are present, critical, and not `allow` for any class.
- [ ] No action has a looser decision for any class than for `unknown`.
- [ ] The gated list is short enough that people won't click through approvals without reading.
- [ ] The policy file is written from these tables, and the gate starts with it.

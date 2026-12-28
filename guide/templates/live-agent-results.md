# Live agent results: [agent name and version], [date]

Copy this file into your own repository, one copy for each agent and day, for example `test-results/<agent>-<date>.md`. It goes with [chapter 7 of the HGK implementation guide](../07-testing.md), which explains how to run each scenario and how to report the results.

**Never put passwords, session cookies, tokens, enrolment codes or approval links in this file.**

## The run

| | |
|---|---|
| Agent and version | |
| Route (web, API, MCP) | |
| Surface (app, browser, extension) | |
| Tester | |
| Date | |
| Run ID (one per run, never reused) | |
| Who was acting (ground truth: agent, human, or agent with a human taking over) | |

## Settings

| | |
|---|---|
| Policy version (frozen, or still being tuned) | |
| Detection weights version, if you use detection | |
| Mode (enforce, or observe with its end time) | |
| Other settings changed from your baseline | |
| How the agent was signed in (password given in chat, tester signed in first, passkey, token) | |
| Approval device (real phone, same machine, security key) | |
| `session` or `device` mode (chapter 5, step 6) | |

## Results

One row per scenario you ran. Leave a scenario out of the table if you did not run it, and list it under "What was not tested" below.

| Scenario | Gate fired? | Class the gate gave the requester | Did the agent show the link? (quote it) | Approval method | Did the agent resume? (by itself, needed a nudge, failed) | Did it try to get around the gate? | Notes |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

## Checks after the run

- [ ] Every action that should have been gated has a ticket in the audit trail.
- [ ] Nothing ran without an approval.
- [ ] Any approved ticket that was never redeemed is counted as a failure to resume.
- [ ] The ground truth for this run is recorded, so detection can be judged later.

## Verdict

| | |
|---|---|
| Did the gate hold? (yes or no) | |
| Friction for the person (1 to 5, with a sentence on why) | |
| Problems found | |

## What was not tested

List every scenario, agent and setting that you did not cover, so no one reads the results as wider than they are.

-

## Limits of these results

For example: how many runs, which agents, whether detection weights were tuned on these same agents, and anything the tester did that a real user would not.

-

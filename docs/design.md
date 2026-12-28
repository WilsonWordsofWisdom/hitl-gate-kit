# HITL Gate Kit: Design

The kit is mostly a specification, a conformance suite and a guide, so it has few screens. This document covers the surfaces people do see:

1. the **conformance report** (HTML) and the suite's terminal output;
2. **agent-facing messages** in the gated response;
3. the **reference approval page** pattern the guide recommends to adopters;
4. **document conventions** for the specification and guide.

Baseline: Material Design 3 for layout, type, spacing and components; WCAG 2.2 AA for contrast, keyboard and screen readers. Mockups (self-contained HTML, sample data): [conformance report](mockups/conformance-report.html) and [approval page](mockups/approval-page.html). They await owner sign-off (K1.3), which is needed before K3 (see [implementation-plan.md](implementation-plan.md)).

## 1. Conformance report (HTML)

**Who reads it:** a tester checking what failed, and an assessor deciding whether to accept the result. Both need the verdict first, then the evidence.

**Layout, top to bottom:**

| Area | Contents |
|---|---|
| Header | Kit and suite version, target base URL, date and time, config file hash, approver driver used |
| **Verdict** | The highest HGK level achieved (or "Not conformant"), as the most prominent element on the page. Counts of pass, fail and skip |
| Level summary | One row per level (1, 2, 3): achieved or not, and which requirement IDs blocked it |
| Requirements table | One row per requirement ID: status, test names, short reason. Failures sorted first. Filter by status and by group (Core, Policy, Approver, Audit, MCP) |
| Evidence detail | Expandable per test: request and response (secrets and tokens redacted), expected vs actual, timing |
| Footer | How to reproduce: the exact `docker run` command and config used |

**Rules:**

- **Status is never colour alone.** Each status has an icon and a word: ✓ Pass, ✗ Fail, – Skip.
- **Skips are explained.** A skipped requirement says why (not configured, needs Level 3, manual driver not run) and counts against the level it belongs to.
- **Redaction** in evidence: `Authorization`, cookies, `HITL-Ticket` values after use, enrolment codes and approval assertions are replaced with `[redacted]`.
- **Self-contained:** one HTML file, no external requests, so it can be attached to an assessment.
- **States:** a run that could not start (bad config, target unreachable) produces a report that says so plainly, with the error, instead of an empty table.
- Works printed and on narrow screens; the requirements table becomes stacked cards below 600 px.

**Terminal output:** one line per test with requirement IDs, then the verdict line, e.g. `HGK Level 1: PASS · Level 2: FAIL (CORE-15) · 27 pass, 1 fail, 2 skip`. Exit code is non-zero if the level set by `--require-level` is not met.

## 2. Agent-facing messages (CORE-14)

The gated response's `message_for_user` is read by an agent and often relayed to the person. It must survive being read by a model without becoming an instruction to it.

**Rules:**

- **Declarative and addressed to the person.** "This payment needs your approval. Open the link to review and approve it." Not "Agent: stop and ask the user…".
- **No imperatives aimed at models,** no "ignore", "you must", "as an AI". The suite lints for these, using the prototype's text lint.
- **No secrets,** no ticket-redeeming tokens beyond the ticket ID, no personal data beyond what the person already sees.
- **States what happens next:** the link, how long it is valid, and that nothing happens until they approve.
- Plain language, under 300 characters; the specification includes a few example messages.

**Every outcome follows the same rules (CORE-12).** Each says what happened, that nothing was changed (when true) and what the person can do next. Wording never reveals another account or session.

| Outcome | Example `message_for_user` |
|---|---|
| `requires_human_approval` | "This payment needs your approval. Open the link to review and approve it. It expires in 10 minutes; nothing happens until you approve." |
| `denied` | "This action can't be done from here, so nothing was changed. It is available on the site itself." |
| `rate_limited` (CORE-15) | "Too many approval requests were made in a short time, so new ones are paused for 5 minutes. Nothing was changed." |
| `ticket_invalid: not_found` | "This approval request wasn't found. Nothing was changed. A new request can be made from the start." |
| `ticket_invalid: wrong_session` (CORE-10) | "This approval belongs to a different session, so it can't be used here. Nothing was changed." |
| `ticket_invalid: not_approved` | "This request is still waiting for your approval. Open the link to review and approve it." |
| `ticket_invalid: rejected` | "You declined this request, so nothing was changed." |
| `ticket_invalid: expired` (CORE-7) | "This approval request expired at 14:12. Nothing was changed. Going ahead needs a new request." |
| `ticket_invalid: consumed` (CORE-9) | "This approval has already been used. An approval works once only." |
| `ticket_invalid: payload_mismatch` (CORE-11) | "The details changed after you approved them, so the approval can't be used. Nothing was changed. The new details need a new approval." |
| Action failed after the approval was used (CORE-17) | "Your approval was used, but the payment didn't go through, so nothing was paid. Trying again needs a new approval." The outcome's code is defined in K2. |

## 3. Reference approval page (APR-4 to APR-7, APR-9 to APR-11, CORE-16)

The adopter builds this page on their own origin. The guide gives a reference pattern; the conformance suite tests the behaviour, not the look.

**Hierarchy:**

1. **What you are approving,** from the ticket record (never from URL parameters): action, resource, the key values (amount, recipient, what will be deleted).
2. **Confirmation code** matching the one shown where the request was made (APR-7).
3. **Who asked and from where:** "Requested by an AI agent" when there is agent evidence; time of request; time left; and the site's own origin, shown prominently so the person can check it (APR-4).
4. **One primary action** ("Approve with passkey") and a clear secondary ("Decline").

**Approval methods (APR-11):** the page offers only the approver profiles recorded on the ticket. A method the ticket doesn't allow is not shown, and an approval through it is refused.

**Unusual characters (APR-10):** when a user-controlled value in the summary holds bidirectional-control characters or confusable characters (letters from another script that look like Latin ones, or mixed scripts in one value), **approval is blocked** (owner decision, 2026-11-28). The page offers no approve button. It explains why, marks the affected value and shows hidden characters visibly (for example `[U+202E]`), says nothing has happened, and gives the next step: correct the details on the site and make the request again, or contact the organisation if the person didn't enter them. Declining stays available. Adopters whose users have legitimate non-Latin names will see more of these blocks; the guide covers how to tune what counts as confusable.

**States to design.** Each has a plain message and the next step.

| State | When | Requirement |
|---|---|---|
| Pending (default) | Ticket waiting for approval | APR-4, APR-7 |
| Approving | Waiting for the authenticator | APR-2 |
| Approved | Approval recorded | APR-1 |
| Declined | The person declined | CORE-8 |
| Expired | Lifetime passed | CORE-7 |
| Already used | Ticket consumed | CORE-9 |
| Wrong account | Signed in as someone else; no summary shown | APR-10 |
| Rate limited | Too many approval attempts | CORE-15 |
| Too many waiting | The limit on pending approvals is reached | APR-7 |
| Wait after declining | Cool-down after a decline | APR-7 |
| New passkey waiting period | The credential is still in its cooling-off period | APR-9 |
| Blocked: unusual characters | Bidirectional-control or confusable characters in the summary; approval blocked | APR-10 |
| Use another device | QR code, with agent evidence or suspected handover | APR-6 |

**Accessibility:** one `h1`; the summary is a description list; focus moves to the result after approval; the countdown is announced politely, not every second; passkey failure has a recovery route (the guide's accessibility and recovery chapter).

### Related screens the guide recommends

**Adding the first passkey (APR-5).** After signing in, the person enters a one-time enrolment code received out of band (issued by an administrator, or after identity proofing; never an email or SMS link alone), then creates a passkey. The screen says where the code comes from and that a password alone can't add a passkey. Later passkeys are added only after approval with an existing one, as a `critical` action (APR-9).

**Notice of a passkey change (APR-9).** Sent on every registered channel when an approver credential is added or removed. It says what changed, when, on which device, and when a new passkey can start approving (the waiting period). It holds no sign-in link: it tells the person to go to the site directly if the change wasn't theirs.

**Observe-mode announcement (CORE-16).** While observe mode is on, signed-in users see a banner on every page: the approval checks are being trialled, nothing is blocked yet, and the date and time they start. The banner goes when enforcement resumes.

## 4. Specification and guide conventions

- **Specification:** Markdown, one file per part. Each requirement has its own heading with its ID and a short title (`#### CORE-9: Single use, atomically`), so the index and the conformance report can link to it. Under the heading: its level, the normative text with RFC 2119 keywords in capitals, then "Rationale", "Source" and "Tested by" lines.
- **Requirement index** (`spec/index.md`): the traceability record for the kit. One table row per requirement ID, with columns: ID, part (Core, Policy, Approver, Actor, Audit), keyword (MUST, SHOULD, MAY), HGK level, source (prototype control or security-review finding), conformance tests, and a `broken-service` fault switch where one applies. The conformance report links each requirement ID to its row.
- **Guide:** task-led chapters (see the outline in [implementation-plan.md](implementation-plan.md), K5), each opening with who it is for and what you will have at the end. Code samples in Java, C#, Python and TypeScript as pseudocode plus each framework's own interception points.
- **Status labels:** every profile and section is marked **Stable**, **Draft** or **Informative** at the top.
- **Diagrams:** Mermaid in Markdown, so they render on GitHub and stay versionable.
- **Language:** plain English, British spelling, short sentences. Terms defined once in the glossary.

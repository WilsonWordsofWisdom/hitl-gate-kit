# 4. Integration patterns

**Status:** Draft · **Version:** 1.0.0

This chapter shows how to put the gate into a service: where it sits, what it does on each request, and which parts you build yourself. It is for the engineers who will do the work. It describes patterns and steps that work in any language and framework, and shows no code for a particular stack. Where a framework has a standard mechanism for a step (middleware, filters, interceptors, decorators), the chapter names the kind of mechanism and leaves you to find its name in your framework.

You should already have the list of gated actions from [chapter 3](03-choosing-what-to-gate.md).

## The pieces

The kit is a specification and a conformance suite, not a library you install. You build, or buy, these parts:

| Part | What it does | Chapter |
|---|---|---|
| **Gate** | Decides `allow`, `gate` or `deny` for each request, creates tickets, and redeems them | This chapter |
| **Policy** | The file from chapter 3 that the gate decides from | [3](03-choosing-what-to-gate.md) |
| **Ticket store** | Keeps the tickets and their state | This chapter |
| **Approval page** | The page where the account holder approves | [5](05-approvers.md) |
| **Approver** | The way the person proves it's them, normally a passkey | [5](05-approvers.md) |
| **Audit log** | A record of every decision and approval | [8](08-operations.md) |

The sections below take the gate and the ticket store in turn. A reference software development kit (SDK) is planned for a later version (chapter 9), so for now you implement these parts from the specification. The `broken-service` example in the kit's repository is a small working implementation for tests. It is built to contain faults, so use it to see the shapes, not as a model of good practice.

## How it fits together

The patterns below are not nine alternatives. Patterns 2 to 5 follow one request from start to finish, in order. Patterns 1 and 6 to 9 are design decisions that those four steps rely on, so settle them early.

This is the life of one gated request, with the pattern that covers each step:

```mermaid
sequenceDiagram
    participant R as Requester
    participant G as Gate (patterns 1, 2)
    participant S as Ticket store (pattern 6)
    participant P as Account holder

    R->>G: 1. Request a gated action
    G->>G: Check the policy and ownership (patterns 2, 8)
    G->>S: 2. Create a ticket (pattern 3)
    G-->>R: Gated response with link and ticket ID
    R->>P: 3. Show the link (pattern 4)
    P->>G: Approve on the approval page (chapter 5)
    R->>G: Poll the ticket status (pattern 4)
    R->>G: 4. Retry with the ticket (pattern 5)
    G->>S: Check, consume and run as one unit
    G-->>R: Result of the action
```

Which section covers which piece of the kit:

| Piece | Where this chapter covers it | Pattern |
| --- | --- | --- |
| Gate | Where it sits, what it does on each request, and how it handles each kind of requester | 1, 2, 3, 5, 7 |
| Policy | Looked up in step 2 of every request | 2 |
| Ticket store | What it must guarantee | 6 |
| Ownership checks | Part of the gate, on every access | 8 |
| What the requester sees | Rules for everything returned to the client | 9 |
| Approval page and approver | The waiting side only here. The page and the approver are in chapter 5 | 4 |
| Audit log | One step when a ticket is created. The rest is in chapter 8 | 3 |

## Pattern 1: One gate in front of everything

**Rule:** every state-changing request passes through one gate, before any of your own logic runs (CORE-1). This includes routes added later, other API versions, background jobs started by a request, and alternative clients.

The gate can sit in one of three places. Choose the one that matches how your service is built.

| Placement | How it works | Use it when | Watch out for |
|---|---|---|---|
| **In the application** | A request filter that wraps your handlers (the "middleware" or "interceptor" of your framework) | One application, one codebase | A route registered outside the filter, or a handler that can be reached another way |
| **In a gateway or proxy in front of the service** | The gateway calls a small gate service, then forwards or refuses the request | Several services share the gate, or you can't change some of them | Anything that reaches a service without passing the gateway, such as an internal call or another network path |
| **A library called at the start of each handler** | Each handler calls the gate itself | Rarely. It is the easiest to get wrong, because every new handler has to remember | A handler that forgets |

**Prefer the first two.** In both, the default is "gated". A request has to be known to the policy to get through, and an unknown state-changing request is denied (CORE-2).

How to check: the conformance suite tests that every listed action is gated, and that the alternative routes it knows how to probe are gated too (`gate-coverage.every-action-gated`, `gate-coverage.no-bypass-routes`). It can't find a route it doesn't know about, so review your route list as well, and list every route in the worksheet from chapter 3.

## Pattern 2: What the gate does with each request

The same steps apply on every path. In this order:

1. **Identify the requester.** Work out which session or client is calling and which user it acts for. This decides who can redeem a ticket (CORE-10).
2. **Look up the action in the policy.** Map the route and method to the action name. If the action isn't in the policy and isn't read-only, the answer is `deny` (CORE-2).
3. **Find the actor class** (`human`, `declared_agent`, `suspected_agent` or `unknown`). If you have no evidence, it is `unknown`. Nothing the client sends can lower it (ACT-1).
4. **Check ownership** of the resource. The user must own it or be allowed to act on it, and a failed check must not reveal whether it exists (CORE-4).
5. **Look up the decision** for that action and class.
6. **Act on the decision.**

| Decision | What the gate does |
|---|---|
| `allow` | Run the action |
| `deny` | Return the `denied` response (HTTP 403, no further fields) |
| `gate` with no ticket on the request | Create a ticket and return the gated response (pattern 3) |
| `gate` with a ticket on the request | Redeem it (pattern 5) |

If any step fails because of an error, such as a policy that can't be read, a database error or a clock fault, the decision is `gate`, or `deny` for a critical action. It is never `allow` (CORE-3). In code, this means that the "something went wrong" branch must end in a refusal. Check that you haven't wrapped the gate in a handler that treats an exception as "carry on".

## Pattern 3: Creating a ticket and the gated response

When the decision is `gate` and the request has no ticket:

1. **Compute two hashes** and keep them with the ticket.
   - The **request hash** covers the method, the route, the resource ID, the query and the canonical body.
   - The **stored-state hash** covers the current stored state of the thing the action will change.

   Both are computed over the values your service will act on, not the raw bytes. The method is in section 6 of the [HGK-Core specification](../spec/HGK-Core.md) (JSON Canonicalization Scheme, RFC 8785, with SHA-256). A request that can't be put into canonical form, such as invalid JSON or an object with duplicate member names, is refused and not hashed (CORE-5).

2. **Create the ticket** with an unguessable ID of at least 128 bits from a secure random number generator (CORE-6), state `pending`, an expiry of at most 10 minutes (CORE-7), and its binding: the user, the requester, the action, the resource, and both hashes (CORE-5).
3. **Return the gated response** (CORE-12). By default it is HTTP 403 with a JSON body:
   - `status`: `requires_human_approval`
   - `action`, `ticket_id`
   - `continue_url`: the approval page for this ticket
   - `message_for_user`: a fixed template
   - `resume.poll`: where to check the ticket, `resume.retry_with_header`: `HITL-Ticket`, and `resume.expires_at`
   - `confirmation_code`, if you use one (chapter 5)

   Build `continue_url` and all other links from origins in your configuration, never from the request's `Host` or `Origin` headers (CORE-13). Build `message_for_user` from fixed templates that contain no user-written text and no instructions aimed at a model (CORE-14).

4. **Write an audit record** (chapter 8).

The exact field names and shapes are in the specification and in the JSON Schemas in [`schemas/`](../schemas/README.md). Your responses should validate against them, and the conformance suite checks that they do.

## Pattern 4: The approval and the waiting client

Between the gated response and the retry, two things happen at the same time.

**The person approves.** They open `continue_url`, which shows what is about to happen, and approve it with their passkey. Chapter 5 covers this. When it succeeds, the ticket moves from `pending` to `approved`. It can also be declined, expire, or be replaced by a newer request for the same action (CORE-8, CORE-18).

**The requester waits.** The client that received the gated response stops, shows or passes on the link to the person, and polls the status endpoint (`resume.poll`) until the ticket is `approved`, or gives up. Only the requester can read the status, and the response must not include the approval summary (CORE-10, CORE-14).

Design the waiting side carefully, because it is where agents and clients most often go wrong:

- **Poll politely**, with a delay between requests, and stop at `resume.expires_at`.
- **Treat any non-approved final state as the end.** A declined or expired ticket means ask the person again, not retry in a loop.
- **Don't try to approve for the person**, and don't open the approval page automatically in the same browser. The approval is meant to be a separate, human step (chapter 2, threat 5).
- **Show the link and the confirmation code** to the person, exactly as returned.

## Pattern 5: Redeeming the ticket

When the requester retries the original request with `HITL-Ticket: <ticket_id>`, the gate checks and consumes the ticket, and runs the action, as one atomic unit (CORE-17). In outline:

1. Start a transaction, or take a lock on the stored state, as your database allows.
2. Check that the ticket exists and belongs to this user (CORE-4), is `approved` and has not expired (CORE-7), and was created by this requester (CORE-10).
3. Recompute the request hash and the stored-state hash. If either differs from the ticket, refuse with `payload_mismatch` and leave the ticket as it is (CORE-11).
4. Change the ticket from `approved` to `consumed` with a conditional update, so that of any number of simultaneous retries, exactly one succeeds. The rest get `ticket_invalid` with reason `consumed` (CORE-9).
5. Run the action, on the approved values, in the same transaction.
6. Commit. If anything before the commit fails, nothing happens and the ticket stays `approved`.

Two details matter:

- **No gap between check and run.** If you check the state, then run the action in a separate step, another request can change the state in between, and the action runs on values nobody approved. Use one transaction, or a compare-and-set on a version number of the stored state (CORE-17).
- **If the action fails after the commit, the ticket stays consumed.** The person must approve again. That is deliberate, because the system can't tell how far the action got.

When a redeem is refused, return the `ticket_invalid` response with the matching `reason`. Don't reveal whether a ticket exists to someone who doesn't own it (CORE-4).

## Pattern 6: The ticket store

The store needs to give you three things:

- **Atomic conditional updates**, so one redeem wins (CORE-9). Any database that supports transactions or a conditional update can do this. A cache or a store without that guarantee can't.
- **Expiry on every read**, not only by a background cleanup job. A ticket past its lifetime is `expired` whether the job has run or not (CORE-7).
- **One clock.** Use the database's clock, or a single trusted source, for expiry and cool-downs. If several servers each use their own clock, they can disagree.

The ticket has exactly one of five states, `pending`, `approved`, `rejected`, `expired` and `consumed`, and only the transitions in CORE-8 are allowed. Write the state change as one function that checks the transition, and use only that function. This keeps a stray update from reopening a decided ticket.

## Pattern 7: Different kinds of requester

The same gate serves all of them. What differs is how you work out who the requester is (CORE-10).

| Requester | Who it is | Notes |
|---|---|---|
| **Web session** | A signed-in browser session | The session is the requester. Protect the state-changing requests from forgery in the usual way, and note the section on cross-site request forgery below |
| **Client application using OAuth** | An application acting for a user with an access token | The requester is the client acting for the user. Check that the token was issued for your service (its audience), and don't accept one meant for another service (CORE-10) |
| **Delegated token** | An agent acting on behalf of a user through token exchange (RFC 8693) | The party named in the outermost `act` claim is part of the requester. Treat the caller as an agent (ACT-4, Level 2) |
| **MCP server or tool** | An AI model calling your service through a Model Context Protocol server | Fits the same gated response. The specification defines a profile for it in v3.0, which isn't released yet. Until then, return the normal gated response as the tool result, and don't accept a token that the MCP server passes through from another service |

A requester that you can't place is `unknown`. Don't add a new kind of caller without deciding which requester it is.

### Cross-site request forgery

When a browser session is the requester, a malicious page could make the person's browser send a state-changing request or a retry. Protect those requests in whichever way your framework supports (a token on the request, or a header the browser won't send cross-site). The conformance suite can be told how your service does this, in its configuration, so that its test requests aren't refused. The approval endpoints are handled separately (chapter 5).

## Pattern 8: Resource ownership everywhere

Check that the user owns the resource on every access: the gated action, the retry, the status endpoint and the approval page (CORE-4). This is where services most often have a gap, because the check is easy to leave out of a new endpoint. Make the ownership check part of the gate and not part of each handler.

## Pattern 9: What the client sees

Everything that comes back to the requester is potentially read by an AI model. Write it knowing a model will read it. Chapter 2 (threat 1) explains why.

- Messages come from fixed templates (CORE-14).
- The approval summary stays on the approval page and is never returned to the requester.
- Don't put user-written text in a message, even a resource's name.
- Keep errors uniform. A denial that explains exactly why helps an attacker probe.

## Checking your integration

You don't have to review all of this by eye. [Chapter 7](07-testing.md) shows how to run the conformance suite against your service. Roughly, these checks match the patterns above:

| Pattern | Suite checks (examples) |
|---|---|
| 1, 2 | `gate-coverage.*`, `policy.unlisted-action-denied`, `fail-closed.decision-error` |
| 3 | `responses.gated-shape`, `responses.configured-origins`, `responses.message-lint`, `tickets.binding`, `tickets.entropy` |
| 5 | `tickets.single-use-concurrent`, `tickets.payload-mismatch`, `tickets.atomic-consume`, `tickets.wrong-session` |
| 6 | `tickets.lifetime`, `tickets.state-machine` |
| 8 | `ownership.*` |

A passing suite is evidence, not proof. The suite checks the service from outside, and some requirements (for example, that the audit store is append-only) need an assessor to look at the system.

## Order of work

A sensible order for a first integration:

1. Load the policy and refuse to start if it is invalid (chapter 3).
2. Put the gate in front of everything, with every action set to `deny`. Check nothing gets through.
3. Add ticket creation and the gated response.
4. Add redemption, with the atomic unit.
5. Add the approval page and the approver (chapter 5).
6. Add audit records and alerts (chapter 8).
7. Run the suite, and fix what it finds (chapter 7).
8. Roll out with observe mode, then enforce (chapter 6).

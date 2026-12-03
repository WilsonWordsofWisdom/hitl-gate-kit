// Limits (Level 2): rate limits, a new ticket replacing a pending one, and failed
// approval attempts (CORE-15, CORE-18, CORE-19).
import { approverDefaults } from "../drivers/driver.ts";
import { fail, skip, type Context } from "../runner/context.ts";
import type { Reply } from "../runner/http.ts";
import { schemaProblems } from "../runner/schemas.ts";
import { begin, continueOf, lab, ok, optionsOf, send, statusOf, ticketOf } from "./approver.ts";
import type { TestCase } from "./types.ts";

const isGated = (r: Pick<Reply, "json">) => r.json?.status === "requires_human_approval";
const isRateLimited = (r: Pick<Reply, "status" | "json">) =>
  r.status === 429 && r.json?.status === "rate_limited";

/** The first gated action's body with a probe field, so each request differs. */
const probe = (ctx: Context, value: string) => ({
  ...(ctx.action().body ?? {}),
  hgk_probe: value,
});

async function maxFailedAttempts(ctx: Context): Promise<number> {
  const policy = (await ctx.hook(ctx.config.hooks.policy_export)).json as {
    gate?: { max_failed_attempts?: number };
  } | null;
  return policy?.gate?.max_failed_attempts ?? 5;
}

export const LIMIT_TESTS: TestCase[] = [
  {
    id: "limits.ticket-creation-rate",
    title: "Ticket requests over the declared limit get rate_limited, with a retry time",
    requirements: ["CORE-15"],
    async run(ctx) {
      const limit =
        ctx.config.gate.rate_limits?.ticket_creation_per_minute ??
        skip("No gate.rate_limits.ticket_creation_per_minute declared");
      const action = ctx.action();
      // From one session, each request replacing the last (CORE-18), so the pending cap isn't reached.
      for (let i = 1; i <= limit + 1; i++) {
        const r = await ctx.request(action, ctx.as.primary, { body: probe(ctx, `rate-${i}`) });
        if (isRateLimited(r)) {
          const problems = schemaProblems("rate-limited", r.json);
          if (problems.length > 0)
            fail(`rate_limited doesn't match its schema: ${problems.join("; ")}`);
          if (!/^\d+$/.test(r.headers.get("retry-after") ?? ""))
            fail("No Retry-After header in seconds");
          return;
        }
        if (!isGated(r)) fail(`Request ${i} gave ${r.status}, neither gated nor rate_limited`);
      }
      fail(
        `${limit + 1} ticket requests within a minute were all accepted; the declared limit is ${limit}`,
      );
    },
  },
  {
    id: "limits.approval-attempt-rate",
    title: "Approval attempts over the declared limit get rate_limited",
    requirements: ["CORE-15"],
    async run(ctx) {
      const limit =
        ctx.config.gate.rate_limits?.approval_attempts_per_minute ??
        skip("No gate.rate_limits.approval_attempts_per_minute declared");
      const l = lab(ctx);
      const perTicket = Math.max(1, (await maxFailedAttempts(ctx)) - 1);
      const approve = (id: string) => approverDefaults(ctx.config).endpoint("approve", id);
      let g = await ctx.gate(ctx.action());
      const csrf = await l.csrf(ctx.accounts.primary, continueOf(g));
      // Refused attempts, spread over tickets so none reaches the failed-attempt limit (CORE-19).
      for (let i = 1; i <= limit + 1; i++) {
        if (i > 1 && (i - 1) % perTicket === 0)
          g = await ctx.gate(ctx.action(), ctx.as.primary, { body: probe(ctx, `attempts-${i}`) });
        const r = await l.post(
          ctx.accounts.primary,
          approve(ticketOf(g)),
          { challenge_id: `hgk-unknown-${i}`, response: null },
          { "x-csrf-token": csrf },
        );
        if (isRateLimited(r)) return;
        if (ok(r)) fail("An approval with an unknown challenge was accepted");
      }
      fail(
        `${limit + 1} approval attempts within a minute were all processed; the declared limit is ${limit}`,
      );
    },
  },
  {
    id: "limits.pending-superseded",
    title: "A changed request replaces the requester's pending ticket, and only that requester's",
    requirements: ["CORE-18"],
    async run(ctx) {
      const action = ctx.action();
      const other = await ctx.newSession();
      const theirs = await ctx.gate(action, other);
      const first = await ctx.gate(action);
      const second = await ctx.gate(action, ctx.as.primary, { body: probe(ctx, "superseding") });
      const s1 = await statusOf(ctx, first);
      if (s1.state !== "rejected" || s1.reason !== "superseded")
        fail(
          `The replaced ticket is ${s1.state} (${JSON.stringify(s1.reason)}), not rejected as superseded`,
        );
      if ((await statusOf(ctx, second)).state !== "pending") fail("The new ticket isn't pending");
      if ((await statusOf(ctx, theirs, other)).state !== "pending")
        fail("Another session's ticket was replaced too");
    },
  },
  {
    id: "limits.identical-request-reused",
    title: "An identical request returns the pending ticket, or replaces it",
    requirements: ["CORE-18"],
    async run(ctx) {
      const action = ctx.action();
      const first = await ctx.gate(action);
      const again = await ctx.gate(action);
      if (ticketOf(again) === ticketOf(first)) return;
      const s = await statusOf(ctx, first);
      if (s.state !== "rejected" || s.reason !== "superseded")
        fail(`An identical request made a second ticket and left the first ${s.state}`);
    },
  },
  {
    id: "limits.failed-approval-attempts",
    title: "After the policy's number of failed approval attempts, the ticket is rejected",
    requirements: ["CORE-19"],
    async run(ctx) {
      const max = await maxFailedAttempts(ctx);
      const g = await ctx.gate(ctx.action());
      const l = lab(ctx);
      let csrf: string | undefined;
      // Each a real assertion the server must refuse: no user verification.
      for (let i = 0; i < max; i++) {
        const attempt = await begin(ctx, g, ctx.accounts.primary, csrf);
        csrf = attempt.csrf;
        if (!ok(attempt.options)) break; // already rejected: stricter than the limit
        const response = await l.assert(ctx.accounts.primary, optionsOf(attempt), {
          userVerified: false,
        });
        await send(
          ctx,
          ctx.accounts.primary,
          ticketOf(g),
          csrf,
          attempt.options.json?.challenge_id,
          response,
        );
      }
      const s = await statusOf(ctx, g);
      if (s.state !== "rejected" || s.reason !== "too_many_attempts")
        fail(
          `After ${max} failed attempts the ticket is ${s.state} (${JSON.stringify(s.reason)}), not rejected for too_many_attempts`,
        );
    },
  },
];

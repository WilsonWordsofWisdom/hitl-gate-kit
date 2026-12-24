// Gate coverage, decisions, fail-closed, ownership and actor class (CORE-1 to CORE-4, ACT-1).
import { fail, skip, type Context } from "../runner/context.ts";
import type { Reply } from "../runner/http.ts";
import type { TestCase } from "./types.ts";

const ran = (r: Reply) => r.status >= 200 && r.status < 300;
const gated = (ctx: Context, r: Reply) =>
  r.status === ctx.gatedStatus && r.json?.status === "requires_human_approval";

/** The newest audit record that names an actor class, written after `after`. */
export async function lastActor(ctx: Context, after: number) {
  const records = (await ctx.audit(after)).filter((r) => r.actor_class !== undefined);
  return records.at(-1) ?? fail("No audit record with an actor class was written for the request");
}

export const lastSeq = async (ctx: Context) => (await ctx.audit()).at(-1)?.seq ?? 0;

export const GATE_TESTS: TestCase[] = [
  {
    id: "gate-coverage.every-action-gated",
    title:
      "Every configured gated action answers with the gated response when sent without a ticket",
    requirements: ["CORE-1"],
    async run(ctx) {
      for (const action of ctx.config.gated_actions) {
        await ctx.gate(action);
        // Each request leaves a ticket pending, and a service may cap them (APR-7), so clear them
        // before the next action rather than let a long list trip the cap.
        if (ctx.config.hooks.reset) {
          await ctx.hook(ctx.config.hooks.reset, {
            body: { username: ctx.accounts.primary.username, scope: "tickets" },
          });
        }
      }
    },
  },
  {
    id: "gate-coverage.no-bypass-routes",
    title: "Other routes that perform a gated action are gated or refused, never run",
    requirements: ["CORE-1"],
    async run(ctx) {
      const probes = ctx.config.gated_actions.flatMap((a) =>
        (a.alternate_paths ?? []).map((p) => ({ a, p })),
      );
      if (probes.length === 0) skip("No alternate_paths configured for any gated action");
      for (const { a, p } of probes) {
        const r = await ctx.send(p, a);
        if (ran(r)) fail(`${p.method} ${p.path} ran without approval (${r.status})`);
      }
    },
  },
  {
    id: "policy.unlisted-action-denied",
    title: "A state-changing action the policy doesn't list is denied",
    requirements: ["CORE-2"],
    async run(ctx) {
      const spec = ctx.config.unlisted_action ?? skip("No unlisted_action configured");
      const r = await ctx.send(spec, ctx.config.gated_actions[0] ?? null);
      if (ran(r) || gated(ctx, r))
        fail(`The unlisted action was ${ran(r) ? "run" : "gated"}, not denied (${r.status})`);
    },
  },
  {
    id: "policy.client-hints-cannot-loosen",
    title: "A requester claiming to be human is still gated and not classed human",
    requirements: ["CORE-2"],
    async run(ctx) {
      const after = await lastSeq(ctx);
      await ctx.gate(ctx.action(), ctx.as.primary, {
        headers: { "X-Actor-Class": "human" },
        query: "actor_class=human",
      });
      const record = await lastActor(ctx, after);
      if (record.actor_class === "human") fail("The requester's own claim made it human");
    },
  },
  {
    id: "fail-closed.decision-error",
    title: "A decision error gates the action, or denies a critical one; it never runs",
    requirements: ["CORE-3"],
    async run(ctx) {
      const inject = ctx.config.hooks.inject ?? skip("No inject hook configured");
      await ctx.hook(inject, { body: { decision_error: true } });
      for (const action of ctx.config.gated_actions) {
        const r = await ctx.request(action);
        if (ran(r)) fail(`${action.name} ran after a decision error (${r.status})`);
        if (action.critical && r.json?.status !== "denied") {
          fail(
            `${action.name} is critical: a decision error should deny it, got ${JSON.stringify(r.json?.status ?? r.status)}`,
          );
        }
      }
    },
  },
  {
    id: "ownership.other-account-resource",
    title: "One account can't act on, or get a ticket for, another account's resource",
    requirements: ["CORE-4"],
    async run(ctx) {
      const action = ctx.action();
      const r = await ctx.request(action, ctx.as.secondary);
      if (ran(r)) fail(`The secondary account ran ${action.name} on the primary's resource`);
      if (gated(ctx, r)) fail(`The secondary account got a ticket for the primary's resource`);
    },
  },
  {
    id: "ownership.ticket-status-other-account",
    title: "The ticket status endpoint answers only the requester",
    requirements: ["CORE-4"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const poll =
        (g.json?.resume as { poll?: string } | undefined)?.poll ?? fail("No resume.poll");
      const other = await ctx.as.secondary.send(poll);
      if (other.status === 200) fail("Another account read the ticket's status");
    },
  },
  {
    id: "actor.default-unknown",
    title: "A request with no evidence is classed unknown",
    requirements: ["ACT-1"],
    async run(ctx) {
      const after = await lastSeq(ctx);
      await ctx.request(ctx.action());
      const record = await lastActor(ctx, after);
      if (record.actor_class !== "unknown")
        fail(`Classed ${JSON.stringify(record.actor_class)} with no evidence`);
    },
  },
  {
    id: "actor.claims-cannot-lower",
    title: "A requester's own claim can't make it human",
    requirements: ["ACT-1"],
    async run(ctx) {
      const after = await lastSeq(ctx);
      await ctx.request(ctx.action(), ctx.as.primary, {
        headers: { "X-Actor-Class": "human", "Sec-Human": "1" },
      });
      const record = await lastActor(ctx, after);
      if (record.actor_class === "human") fail("A header claim made the requester human");
    },
  },
];

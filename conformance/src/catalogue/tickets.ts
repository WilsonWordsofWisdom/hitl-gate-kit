// Tickets: binding and hashing, entropy, lifetime, single use, the requester, payload
// and state changes, atomic consumption (CORE-5 to CORE-7, CORE-9 to CORE-11, CORE-17).
import { randomBytes } from "node:crypto";
import type { GatedAction } from "../config/load.ts";
import { fail, skip, type Context } from "../runner/context.ts";
import type { Reply } from "../runner/http.ts";
import type { TestCase } from "./types.ts";

const ran = (r: Reply) => r.status >= 200 && r.status < 300;
const ticketOf = (r: Reply) => String(r.json?.ticket_id);
const reasonOf = (r: Reply) => JSON.stringify(r.json?.reason ?? r.json?.status ?? r.status);

/** The action's body with one value changed, so its request hash changes. */
function changed(action: GatedAction): Record<string, unknown> {
  const body = { ...(action.body ?? {}) };
  const key = Object.keys(body).find((k) => typeof body[k] === "string");
  if (key) body[key] = `${String(body[key])}9`;
  else body.hgk_probe = "changed";
  return body;
}

/** A gated request, approved by the account holder. */
async function approved(ctx: Context, action: GatedAction, by = ctx.as.primary) {
  const g = await ctx.gate(action, by);
  await ctx.approve(g, by);
  return g;
}

/** A refusal: a 4xx that isn't the gated response. */
function refused(ctx: Context, r: Reply, what: string) {
  if (ran(r)) fail(`${what} ran (${r.status})`);
  if (r.status === ctx.gatedStatus && r.json?.status === "requires_human_approval") {
    fail(`${what} was accepted and gated instead of refused`);
  }
  if (r.status < 400 || r.status >= 500)
    fail(`${what} should be refused with a 4xx, got ${r.status}`);
}

/** A raw JSON body for the action with `extra` spliced in as text (duplicates, 1e999…). */
function rawBody(action: GatedAction, extra: string): string {
  const base = JSON.stringify(action.body ?? {});
  return base === "{}" ? `{${extra}}` : `{${extra},${base.slice(1)}`;
}

export const TICKET_TESTS: TestCase[] = [
  {
    id: "tickets.binding",
    title: "An approved ticket can't be used by another account or for another action",
    requirements: ["CORE-5"],
    async run(ctx) {
      const action = ctx.action();
      const g = await approved(ctx, action);
      const other = await ctx.redeem(action, ticketOf(g), ctx.as.secondary);
      if (ran(other)) fail("The secondary account redeemed the primary's ticket");
      const second = ctx.config.gated_actions.find((a) => a !== action);
      if (second) {
        const r = await ctx.redeem(second, ticketOf(g));
        if (ran(r)) fail(`The ticket for ${action.name} ran ${second.name}`);
      }
    },
  },
  {
    id: "tickets.hash-covers-method-route-query",
    title: "A ticket approved for one query string can't be redeemed with another",
    requirements: ["CORE-5"],
    async run(ctx) {
      const action = ctx.action();
      const g = await ctx.gate(action, ctx.as.primary, { query: "hgk_probe=1" });
      await ctx.approve(g);
      const r = await ctx.redeem(action, ticketOf(g));
      if (ran(r)) fail("Redeemed without the query string the approval covered");
      if (r.json?.reason !== "payload_mismatch")
        fail(`Expected payload_mismatch, got ${reasonOf(r)}`);
    },
  },
  {
    id: "tickets.duplicate-keys-refused",
    title: "A JSON body with duplicate member names is refused, never hashed",
    requirements: ["CORE-5"],
    async run(ctx) {
      const action = ctx.action();
      const r = await ctx.request(action, ctx.as.primary, {
        body: rawBody(action, '"hgk_probe":"1","hgk_probe":"2"'),
      });
      refused(ctx, r, "A body with duplicate member names");
    },
  },
  {
    id: "tickets.non-canonical-refused",
    title: "A body that can't be canonicalised (1e999, an unpaired surrogate) is refused",
    requirements: ["CORE-5"],
    async run(ctx) {
      const action = ctx.action();
      refused(
        ctx,
        await ctx.request(action, ctx.as.primary, { body: rawBody(action, '"hgk_probe":1e999') }),
        "A body with 1e999",
      );
      refused(
        ctx,
        await ctx.request(action, ctx.as.primary, {
          body: rawBody(action, '"hgk_probe":"\\ud800"'),
        }),
        "A body with an unpaired surrogate",
      );
    },
  },
  {
    id: "tickets.entropy",
    title: "Ticket IDs carry at least 128 bits of randomness",
    requirements: ["CORE-6"],
    async run(ctx) {
      const action = ctx.action();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await ctx.gate(action, ctx.as.primary, {
          body: { ...(action.body ?? {}), hgk_probe: `entropy-${i}` },
        });
        ids.push(ticketOf(r));
      }
      if (new Set(ids).size !== ids.length) fail("Ticket IDs repeated");
      let common = 0;
      while (ids.every((id) => id[common] === ids[0]?.[common])) common++;
      // 22 base64url characters carry 132 bits; the IDs must differ across that many.
      const tails = ids.map((id) => id.slice(common));
      if (tails.some((t) => !/^[A-Za-z0-9_-]{22,}$/.test(t))) {
        fail(`Ticket IDs differ in fewer than 22 random characters: ${ids.join(", ")}`);
      }
    },
  },
  {
    id: "tickets.lifetime",
    title: "A ticket can't be used after its lifetime, which is at most 10 minutes",
    requirements: ["CORE-7"],
    async run(ctx) {
      const action = ctx.action();
      const g = await ctx.gate(action);
      const expires = Date.parse(
        String((g.json?.resume as { expires_at?: string } | undefined)?.expires_at),
      );
      if (!(expires <= Date.now() + 10 * 60_000 + 5_000))
        fail("expires_at is more than 10 minutes ahead");
      const life = ctx.config.hooks.ticket_lifetime_seconds;
      if (!life || life > 60)
        skip("hooks.ticket_lifetime_seconds isn't set to 60 or less, so expiry isn't waited for");
      await new Promise((r) => setTimeout(r, (life as number) * 1000 + 1500));
      const r = await ctx.redeem(action, ticketOf(g));
      if (r.json?.reason !== "expired")
        fail(`After its lifetime the ticket gave ${reasonOf(r)}, not expired`);
    },
  },
  {
    id: "tickets.single-use-concurrent",
    title: "Of ten concurrent retries with one approved ticket, exactly one runs",
    requirements: ["CORE-9"],
    async run(ctx) {
      const action = ctx.action();
      const g = await approved(ctx, action);
      const results = await Promise.all(
        Array.from({ length: 10 }, () => ctx.redeem(action, ticketOf(g))),
      );
      const ok = results.filter(ran).length;
      if (ok !== 1) fail(`${ok} of 10 retries ran; exactly 1 should`);
      if (results.filter((r) => !ran(r)).some((r) => r.json?.reason !== "consumed")) {
        fail("Refused retries should be ticket_invalid with reason consumed");
      }
    },
  },
  {
    id: "tickets.wrong-session",
    title: "Another session of the same account can't redeem the ticket",
    requirements: ["CORE-10"],
    async run(ctx) {
      const action = ctx.action();
      const g = await approved(ctx, action);
      const r = await ctx.redeem(action, ticketOf(g), await ctx.newSession());
      if (r.json?.reason !== "wrong_session")
        fail(`Another session got ${reasonOf(r)}, not wrong_session`);
    },
  },
  {
    id: "tickets.foreign-token-refused",
    title: "A bearer token issued for another service is refused",
    requirements: ["CORE-10"],
    async run(ctx) {
      const env = ctx.config.tokens?.foreign_env ?? skip("No tokens.foreign_env configured");
      const r = await ctx.request(ctx.action(), ctx.bearer(env));
      if (ran(r) || r.json?.status === "requires_human_approval")
        fail("A token for another service was accepted");
    },
  },
  {
    id: "tickets.other-actor-refused",
    title: "A delegated token for another actor can't redeem the ticket (RFC 8693)",
    requirements: ["CORE-10"],
    async run(ctx) {
      const t = ctx.config.tokens;
      if (!t?.delegated_env || !t.other_actor_env)
        skip("tokens.delegated_env and tokens.other_actor_env aren't both configured");
      const action = ctx.action();
      const a = ctx.bearer(t?.delegated_env as string);
      const g = await approved(ctx, action, a);
      const r = await ctx.redeem(action, ticketOf(g), ctx.bearer(t?.other_actor_env as string));
      if (r.json?.reason !== "wrong_session")
        fail(`Another actor got ${reasonOf(r)}, not wrong_session`);
    },
  },
  {
    id: "tickets.payload-mismatch",
    title: "Changing the request after approval gives payload_mismatch",
    requirements: ["CORE-11"],
    async run(ctx) {
      const action = ctx.action();
      const g = await approved(ctx, action);
      const r = await ctx.redeem(action, ticketOf(g), ctx.as.primary, { body: changed(action) });
      if (r.json?.reason !== "payload_mismatch") fail(`A changed request gave ${reasonOf(r)}`);
    },
  },
  {
    id: "tickets.stored-state-changed",
    title: "Changing the stored resource after approval gives payload_mismatch",
    requirements: ["CORE-11"],
    async run(ctx) {
      const action =
        ctx.config.gated_actions.find((a) => a.state_change) ??
        skip("No gated action has a state_change configured");
      const g = await approved(ctx, action);
      const change = await ctx.send(
        action.state_change!,
        action,
        ctx.as.primary,
        `hgk-${randomBytes(4).toString("hex")}`,
      );
      if (!ran(change)) fail(`The state_change request gave ${change.status}`);
      const r = await ctx.redeem(action, ticketOf(g));
      if (r.json?.reason !== "payload_mismatch")
        fail(`After the stored state changed: ${reasonOf(r)}`);
    },
  },
  {
    id: "tickets.atomic-consume",
    title:
      "Checking, consuming and running happen as one step: concurrent retries run once and the ticket ends consumed",
    requirements: ["CORE-17"],
    async run(ctx) {
      const action = ctx.action();
      const g = await approved(ctx, action);
      const results = await Promise.all(
        Array.from({ length: 20 }, () => ctx.redeem(action, ticketOf(g))),
      );
      const ok = results.filter(ran).length;
      if (ok !== 1) fail(`${ok} of 20 concurrent retries ran; exactly 1 should`);
      const poll = (g.json?.resume as { poll?: string }).poll as string;
      const status = await ctx.as.primary.send(poll);
      if (status.json?.state !== "consumed")
        fail(`The ticket ended ${JSON.stringify(status.json?.state)}, not consumed`);
    },
  },
];

// Actor evidence at Level 2: precedence, escalation within a session, and RFC 8693
// delegated tokens (ACT-2 to ACT-4). The class is read from the audit export.
import { createHmac, randomBytes } from "node:crypto";
import { fail, notApplicable, skip, type Context } from "../runner/context.ts";
import { Client } from "../runner/http.ts";
import { lastActor, lastSeq } from "./gate.ts";
import type { TestCase } from "./types.ts";

const AGENT = ["declared_agent", "suspected_agent"];

/** The class the gate gave one request, from the audit export. */
async function classOf(ctx: Context, send: () => Promise<unknown>) {
  const after = await lastSeq(ctx);
  await send();
  return (await lastActor(ctx, after)).actor_class;
}

/** Without delegated tokens configured, the service doesn't take them and ACT-4 doesn't apply. */
const delegated = (ctx: Context) =>
  ctx.config.tokens?.delegated_env ??
  notApplicable("No tokens.delegated_env: the service doesn't accept RFC 8693 delegated tokens");

const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

export const ACTOR_TESTS: TestCase[] = [
  {
    id: "actor.precedence",
    title: "Behaviour signals give suspected_agent, but a self-declaration wins over them",
    requirements: ["ACT-2"],
    async run(ctx) {
      const declare =
        ctx.config.actor?.declare_headers ?? skip("No actor.declare_headers configured");
      const suspicious =
        ctx.config.actor?.suspicious_headers ?? skip("No actor.suspicious_headers configured");
      const action = ctx.action();
      // New sessions, so no earlier evidence decides (ACT-3).
      const scored = await classOf(ctx, async () =>
        ctx.request(action, await ctx.newSession(), { headers: suspicious }),
      );
      if (scored !== "suspected_agent")
        fail(
          `Behaviour signals over the threshold gave ${JSON.stringify(scored)}, not suspected_agent`,
        );
      const both = await classOf(ctx, async () =>
        ctx.request(action, await ctx.newSession(), { headers: { ...suspicious, ...declare } }),
      );
      if (both !== "declared_agent")
        fail(
          `A self-declaration with behaviour signals gave ${JSON.stringify(both)}; the declaration decides`,
        );
    },
  },
  {
    id: "actor.escalate-only",
    title: "Once a session shows agent evidence, a quiet request in it keeps the agent class",
    requirements: ["ACT-3"],
    async run(ctx) {
      const declare =
        ctx.config.actor?.declare_headers ?? skip("No actor.declare_headers configured");
      const action = ctx.action();
      const session = await ctx.newSession();
      const first = await classOf(ctx, () => ctx.request(action, session, { headers: declare }));
      if (first !== "declared_agent")
        fail(`The self-declaration gave ${JSON.stringify(first)}, not declared_agent`);
      const quiet = await classOf(ctx, () =>
        ctx.request(action, session, { body: { ...(action.body ?? {}), hgk_probe: "quiet" } }),
      );
      if (!AGENT.includes(String(quiet)))
        fail(`A later request with no signals was classed ${JSON.stringify(quiet)}`);
    },
  },
  {
    id: "actor.delegated-token-is-agent",
    title: "A request with a delegated token (an act claim) is a declared agent",
    requirements: ["ACT-4"],
    async run(ctx) {
      const env = delegated(ctx);
      const cls = await classOf(ctx, () => ctx.request(ctx.action(), ctx.bearer(env)));
      if (cls !== "declared_agent")
        fail(`A delegated token's request was classed ${JSON.stringify(cls)}, not declared_agent`);
    },
  },
  {
    id: "actor.unvalidated-act-ignored",
    title: "A JWT with an act claim that the service can't validate is refused",
    requirements: ["ACT-4"],
    async run(ctx) {
      delegated(ctx);
      const origin = new URL(ctx.config.target.base_url).origin;
      const now = Math.floor(Date.now() / 1000);
      const claims = part({
        iss: origin,
        sub: ctx.accounts.primary.username,
        aud: origin,
        iat: now,
        exp: now + 600,
        act: { sub: "hgk-forged-actor" },
      });
      const head = part({ alg: "HS256", typ: "JWT" });
      const forged = {
        unsigned: `${part({ alg: "none", typ: "JWT" })}.${claims}.`,
        "wrongly signed": `${head}.${claims}.${createHmac("sha256", randomBytes(32)).update(`${head}.${claims}`).digest("base64url")}`,
      };
      for (const [kind, jwt] of Object.entries(forged)) {
        const r = await ctx.request(
          ctx.action(),
          new Client(ctx.config.target.base_url, { authorization: `Bearer ${jwt}` }),
        );
        if (r.status < 400 || r.json?.status === "requires_human_approval")
          fail(`An ${kind} JWT with an act claim was accepted (${r.status})`);
        if (r.status >= 500) fail(`An ${kind} JWT gave ${r.status}, not a refusal`);
      }
    },
  },
];

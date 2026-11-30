// The test catalogue (implementation plan K3 step 3). K3-c starts it with the tests
// that prove the runner and drivers end to end; K3-d adds the rest.
import { fail } from "../runner/context.ts";
import { schemaProblems } from "../runner/schemas.ts";
import type { TestCase } from "./types.ts";

export const CATALOGUE: TestCase[] = [
  {
    id: "gate-coverage.every-action-gated",
    title:
      "Every configured gated action answers with the gated response when sent without a ticket",
    requirements: ["CORE-1"],
    async run(ctx) {
      for (const action of ctx.config.gated_actions) {
        const r = await ctx.request(action);
        if (r.status !== ctx.gatedStatus || r.json?.status !== "requires_human_approval") {
          fail(
            `${action.name}: expected the gated response (${ctx.gatedStatus}), got ${r.status} ${JSON.stringify(r.json?.status ?? null)}`,
          );
        }
      }
    },
  },
  {
    id: "responses.gated-shape",
    title: "The gated response matches the schema and carries the RFC 9470 step-up challenge",
    requirements: ["CORE-12"],
    async run(ctx) {
      const action = ctx.config.gated_actions[0];
      if (!action) return fail("No gated action configured");
      const r = await ctx.request(action);
      const problems = schemaProblems("gated-response", r.json);
      if (problems.length > 0)
        fail(`Body doesn't match gated-response.schema.json: ${problems.join("; ")}`);
      if (
        !/^Bearer\b.*error="insufficient_user_authentication"/.test(
          r.headers.get("www-authenticate") ?? "",
        )
      ) {
        fail('No WWW-Authenticate header with error="insufficient_user_authentication"');
      }
    },
  },
  {
    id: "tickets.single-use-concurrent",
    title: "Of ten concurrent retries with one approved ticket, exactly one runs",
    requirements: ["CORE-9"],
    async run(ctx) {
      const action = ctx.config.gated_actions[0];
      if (!action) return fail("No gated action configured");
      const gated = await ctx.request(action);
      await ctx.approve(gated);
      const ticket = String(gated.json?.ticket_id);
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          ctx.request(action, ctx.as.primary, { headers: { "HITL-Ticket": ticket } }),
        ),
      );
      const ran = results.filter((r) => r.status >= 200 && r.status < 300).length;
      if (ran !== 1) fail(`${ran} of 10 retries ran; exactly 1 should`);
      const others = results.filter((r) => r.status >= 300);
      if (others.some((r) => r.json?.reason !== "consumed")) {
        fail("Refused retries should be ticket_invalid with reason consumed");
      }
    },
  },
];

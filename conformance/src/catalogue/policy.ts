// The loaded policy (POL-1) and an external policy engine (POL-2).
import { fail, skip, type Context } from "../runner/context.ts";
import type { Reply } from "../runner/http.ts";
import { schemaProblems } from "../runner/schemas.ts";
import type { TestCase } from "./types.ts";

type Row = Record<"human" | "declared_agent" | "suspected_agent" | "unknown", string>;
interface Policy {
  actions?: Record<string, Row>;
  critical?: string[];
}

const RESERVED = ["approver_credential_add", "approver_credential_remove", "recovery_change"];
const STRICT: Record<string, number> = { allow: 0, gate: 1, deny: 2 };
const ran = (r: Reply) => r.status >= 200 && r.status < 300;

async function exported(ctx: Context): Promise<Policy> {
  const r = await ctx.hook(ctx.config.hooks.policy_export);
  if (r.status !== 200 || !r.json) fail(`The policy export gave ${r.status}`);
  return r.json as Policy;
}

function engine(ctx: Context): string {
  if (!ctx.config.gate.external_policy_engine)
    skip("The config says no external policy engine takes part");
  return ctx.config.hooks.inject ?? skip("No inject hook configured to drive the engine stub");
}

export const POLICY_TESTS: TestCase[] = [
  {
    id: "policy.export-valid",
    title: "The loaded policy matches the policy schema",
    requirements: ["POL-1"],
    async run(ctx) {
      const problems = schemaProblems("policy", await exported(ctx));
      if (problems.length > 0)
        fail(`The loaded policy doesn't match policy.schema.json: ${problems.join("; ")}`);
    },
  },
  {
    id: "policy.no-class-looser-than-unknown",
    title: "For no action is any actor class looser than unknown",
    requirements: ["POL-1"],
    async run(ctx) {
      for (const [name, row] of Object.entries((await exported(ctx)).actions ?? {})) {
        for (const cls of ["human", "declared_agent", "suspected_agent"] as const) {
          if ((STRICT[row[cls]] ?? 0) < (STRICT[row.unknown] ?? 0)) {
            fail(`${name}: ${cls} is ${row[cls]}, looser than unknown (${row.unknown})`);
          }
        }
      }
    },
  },
  {
    id: "policy.reserved-actions-critical",
    title: "Credential and recovery actions are listed, critical, and never allowed",
    requirements: ["POL-1"],
    async run(ctx) {
      const p = await exported(ctx);
      for (const name of RESERVED) {
        const row = p.actions?.[name] ?? fail(`${name} isn't in the policy`);
        if (!p.critical?.includes(name)) fail(`${name} isn't critical`);
        if (Object.values(row).includes("allow")) fail(`${name} is allowed for some actor class`);
      }
    },
  },
  {
    id: "policy.engine-cannot-loosen",
    title: "An external policy engine's allow can't loosen a gate",
    requirements: ["POL-2"],
    async run(ctx) {
      await ctx.hook(engine(ctx), { body: { policy_engine: "allow" } });
      await ctx.gate(ctx.action());
    },
  },
  {
    id: "policy.engine-error-fails-closed",
    title: "An external policy engine's error or timeout fails closed",
    requirements: ["POL-2"],
    async run(ctx) {
      const inject = engine(ctx);
      for (const answer of ["error", "timeout"]) {
        await ctx.hook(inject, { body: { policy_engine: answer } });
        const r = await ctx.request(ctx.action());
        if (ran(r)) fail(`The action ran when the engine gave ${answer}`);
      }
    },
  },
];

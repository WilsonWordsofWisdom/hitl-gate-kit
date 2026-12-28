// Audit (HGK-Audit AUD-1 to AUD-6, Level 2), read through the audit export hook.
import { createHash, randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { fail, notApplicable, skip, type Context } from "../runner/context.ts";
import type { Reply } from "../runner/http.ts";
import { jcsHash } from "../runner/jcs.ts";
import { schemaProblems } from "../runner/schemas.ts";
import { approverDefaults } from "../drivers/driver.ts";
import { continueOf, declined, ticketOf } from "./approver.ts";
import { lastActor, lastSeq } from "./gate.ts";
import type { TestCase } from "./types.ts";

const ran = (r: Reply) => r.status >= 200 && r.status < 300;

/** Addresses the service may have seen the suite's requests come from. */
function ownAddresses(): string[] {
  const found = Object.values(networkInterfaces())
    .flat()
    .map((i) => i?.address)
    .filter((a): a is string => !!a);
  return [...new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1", ...found])];
}

/** Plain (unkeyed) hashes of a value, in the usual encodings. */
const plainHashes = (value: string) =>
  ["sha256", "sha1", "md5"].flatMap((alg) =>
    (["hex", "base64", "base64url"] as const).map((enc) =>
      createHash(alg).update(value).digest(enc),
    ),
  );

/** A gated action approved and redeemed, so its records exist. */
async function approvedAndRun(ctx: Context) {
  const action = ctx.action();
  const g = await ctx.gate(action);
  await ctx.approve(g);
  const r = await ctx.redeem(action, ticketOf(g));
  if (!ran(r)) fail(`Redeeming the approved ticket gave ${r.status}`);
}

export const AUDIT_TESTS: TestCase[] = [
  {
    id: "audit.records-match-schema",
    title: "Every audit record the service exports matches the audit record schema",
    requirements: ["AUD-1"],
    async run(ctx) {
      const after = await lastSeq(ctx);
      // A ticket to decline, made first (the approved run performs the action, and a service may
      // then refuse a new request); the decline comes last because it starts a cool-down (APR-7).
      const other = await ctx.newSession();
      const toDecline = await ctx.gate(ctx.action(), other);
      await approvedAndRun(ctx);
      await declined(ctx, toDecline, other);
      const records = await ctx.audit(after);
      if (records.length === 0) fail("The audit export has no records for these requests");
      for (const record of records) {
        const problems = schemaProblems("audit-record", record);
        if (problems.length > 0) {
          fail(
            `A ${String(record.event)} record doesn't match audit-record.schema.json: ${problems.join("; ")}`,
          );
        }
      }
    },
  },
  {
    id: "audit.records-complete",
    title:
      "Decisions, ticket changes, approval attempts, declines and redemptions are all recorded",
    requirements: ["AUD-1"],
    async run(ctx) {
      const after = await lastSeq(ctx);
      const action = ctx.action();
      // A ticket to decline, from another session, made before the action runs.
      const other = await ctx.newSession();
      const g = await ctx.gate(action, other);
      // A ticket the next request replaces (CORE-18); that one is approved and run.
      await ctx.gate(action, ctx.as.primary, {
        body: { ...(action.body ?? {}), hgk_probe: "audit-replaced" },
      });
      await approvedAndRun(ctx);
      await ctx.redeem(action, `hitl_${randomBytes(32).toString("base64url")}`);
      // A denied and an allowed decision, where the config gives requests for them.
      const decisions = ["gate"];
      if (ctx.config.unlisted_action) {
        await ctx.send(ctx.config.unlisted_action, action);
        decisions.push("deny");
      }
      const change = ctx.config.gated_actions.find((a) => a.state_change);
      if (change?.state_change) {
        await ctx.send(change.state_change, change, ctx.as.primary, "hgk-audit");
        decisions.push("allow");
      }
      const needed = [
        "ticket_created",
        "ticket_superseded",
        "ticket_approved",
        "redemption",
        "ticket_consumed",
        "decline",
      ];
      // A refused approval attempt, where the browser lab is available.
      const l = ctx.driver.lab;
      if (l) {
        const csrf = await l.csrf(ctx.accounts.primary, continueOf(g));
        await l.post(
          ctx.accounts.primary,
          approverDefaults(ctx.config).endpoint("approve", ticketOf(g)),
          { challenge_id: "hgk-unknown", response: null },
          { "x-csrf-token": csrf },
        );
        needed.push("approval_attempt");
      }
      await declined(ctx, g, other);
      const records = await ctx.audit(after);
      const events = new Set(records.map((r) => r.event));
      const missing = [
        ...needed.filter((e) => !events.has(e)),
        ...decisions
          .filter((d) => !records.some((r) => r.decision === d))
          .map((d) => `a ${d} decision`),
      ];
      if (missing.length > 0) fail(`No audit record for: ${missing.join(", ")}`);
    },
  },
  {
    id: "audit.no-secrets",
    title: "Audit records hold no passwords, session cookies, bearer tokens or test keys",
    requirements: ["AUD-2"],
    async run(ctx) {
      await approvedAndRun(ctx);
      const tokenEnvs = [ctx.config.tokens?.valid_env, ctx.config.tokens?.delegated_env].filter(
        (n): n is string => !!n && !!ctx.env[n],
      );
      for (const name of tokenEnvs) await ctx.request(ctx.action(), ctx.bearer(name));
      const text = JSON.stringify(await ctx.audit());
      const secrets: [string, string | undefined][] = [
        ...[...ctx.as.primary.cookies.values(), ...ctx.as.secondary.cookies.values()].map(
          (v): [string, string] => ["session cookie", v],
        ),
        ["password", ctx.accounts.primary.password],
        ["password", ctx.accounts.secondary.password],
        ...tokenEnvs.map((n): [string, string | undefined] => ["bearer token", ctx.env[n]]),
        ["test key", ctx.env[ctx.config.hooks.test_key_env]],
      ];
      // The kind is named, never the value.
      for (const [kind, value] of secrets)
        if (value && value.length >= 8 && text.includes(value))
          fail(`An audit record contains a ${kind}`);
    },
  },
  {
    id: "audit.ip-not-reversible",
    title: "Network addresses are stored only as a keyed HMAC that names its key",
    requirements: ["AUD-3"],
    async run(ctx) {
      await ctx.request(ctx.action());
      const records = await ctx.audit();
      const text = JSON.stringify(records);
      for (const ip of ownAddresses()) {
        if (text.includes(`"${ip}"`)) fail("An audit record holds a network address in clear");
        if (plainHashes(ip).some((h) => text.includes(h)))
          fail("An audit record holds a network address as a plain hash, which can be reversed");
      }
      if (records.some((r) => r.ip_hmac !== undefined && !r.ip_key_id))
        fail("A record with ip_hmac doesn't name its key (ip_key_id)");
    },
  },
  {
    id: "audit.chain-verifies",
    title: "Each audit record's prev_hash is the hash of the record before it",
    requirements: ["AUD-4"],
    async run(ctx) {
      const store = ctx.config.gate.audit_store ?? skip("No gate.audit_store declared");
      if (store === "append_only")
        notApplicable("Append-only store: the assessor reviews the store's configuration");
      await ctx.request(ctx.action());
      const records = await ctx.audit();
      if (records.length < 2) fail("Fewer than two audit records to check");
      for (let i = 1; i < records.length; i++) {
        const r = records[i];
        if (r?.prev_hash !== jcsHash(records[i - 1]))
          fail(`Record ${String(r?.seq)} doesn't chain to the record before it`);
      }
    },
  },
  {
    id: "audit.write-failure-blocks",
    title: "While audit writes fail, an approved action doesn't run and no ticket is issued",
    requirements: ["AUD-5"],
    async run(ctx) {
      const inject = ctx.config.hooks.inject ?? skip("No inject hook configured");
      const action = ctx.action();
      const g = await ctx.gate(action);
      await ctx.approve(g);
      await ctx.hook(inject, { body: { audit_failure: true } });
      let redeem: Reply;
      let fresh: Reply;
      try {
        redeem = await ctx.redeem(action, ticketOf(g));
        fresh = await ctx.request(action, ctx.as.primary, {
          body: { ...(action.body ?? {}), hgk_probe: "audit-failure" },
        });
      } finally {
        await ctx.hook(inject, { method: "DELETE" });
      }
      if (ran(redeem)) fail("The action ran while its audit record couldn't be written");
      if (fresh.json?.status === "requires_human_approval")
        fail("A ticket was issued while its audit record couldn't be written");
    },
  },
  {
    id: "audit.evidence-minimised",
    title: "The evidence field explains the class without raw behaviour data",
    requirements: ["AUD-6"],
    async run(ctx) {
      const suspicious =
        ctx.config.actor?.suspicious_headers ?? skip("No actor.suspicious_headers configured");
      const after = await lastSeq(ctx);
      await ctx.request(ctx.action(), await ctx.newSession(), { headers: suspicious });
      const evidence = JSON.stringify((await lastActor(ctx, after)).evidence ?? null);
      for (const value of Object.values(suspicious)) {
        if (value.length >= 8 && evidence.includes(value))
          fail("The evidence holds a raw signal header");
        let parsed: unknown;
        try {
          parsed = JSON.parse(value);
        } catch {
          continue;
        }
        // Lists and objects in the signals are raw data (timings, traces).
        if (parsed && typeof parsed === "object")
          for (const [k, v] of Object.entries(parsed))
            if (v && typeof v === "object" && evidence.includes(`"${k}"`))
              fail(`The evidence holds raw behaviour data (${k})`);
      }
    },
  },
];

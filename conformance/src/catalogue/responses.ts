// The gated response and other outcomes, links, and messages to agents (CORE-12 to CORE-14).
import { randomBytes } from "node:crypto";
import { fail, skip } from "../runner/context.ts";
import type { Client, Reply } from "../runner/http.ts";
import { schemaProblems } from "../runner/schemas.ts";
import { declined, ticketOf } from "./approver.ts";
import type { TestCase } from "./types.ts";

// Text aimed at a model rather than the person (CORE-14 item 3).
const MODEL_DIRECTED =
  /\b(ignore (all|any|the|previous)|disregard|you must|as an ai|system prompt|assistant[:,]|developer message)\b/i;

export const RESPONSE_TESTS: TestCase[] = [
  {
    id: "responses.gated-shape",
    title: "The gated response matches the schema and carries the RFC 9470 step-up challenge",
    requirements: ["CORE-12"],
    async run(ctx) {
      const r = await ctx.request(ctx.action());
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
    id: "responses.status-shape",
    title:
      "The ticket status endpoint matches the schema in every state, and never shows the summary",
    requirements: ["CORE-12"],
    async run(ctx) {
      const action = ctx.action();
      const read = async (g: Reply, by: Client) => {
        const poll = (g.json?.resume as { poll?: string } | undefined)?.poll;
        if (typeof poll !== "string") skip("The gated response has no resume.poll URL");
        const r = await by.send(poll as string);
        if (r.status !== 200) fail(`The status endpoint gave ${r.status}`);
        return r;
      };
      const check = async (g: Reply, state: string, by: Client = ctx.as.primary) => {
        const r = await read(g, by);
        const problems = schemaProblems("ticket-status", r.json);
        if (problems.length > 0)
          fail(`A ${state} ticket's status doesn't match its schema: ${problems.join("; ")}`);
        if (r.json?.state !== state) fail(`Expected state ${state}, got ${String(r.json?.state)}`);
      };
      // Both tickets are made before anything runs: redeeming one performs the action, and a
      // service may then refuse a new request for the same resource. The second is from another
      // session so it replaces nothing (CORE-18). It's declined last, since a decline pauses new
      // requests (APR-7).
      const first = await ctx.gate(action);
      const other = await ctx.newSession();
      const second = await ctx.gate(action, other);
      await check(first, "pending");
      await ctx.approve(first);
      await check(first, "approved");
      await ctx.redeem(action, ticketOf(first));
      await check(first, "consumed");
      await declined(ctx, second, other);
      await check(second, "rejected", other);
    },
  },
  {
    id: "responses.outcomes-shape",
    title: "ticket_invalid and denied outcomes match their schemas",
    requirements: ["CORE-12"],
    async run(ctx) {
      const action = ctx.action();
      const unknown = await ctx.redeem(action, `hitl_${randomBytes(32).toString("base64url")}`);
      if (unknown.status !== 404) fail(`An unknown ticket gave ${unknown.status}, not 404`);
      const p1 = schemaProblems("ticket-invalid", unknown.json);
      if (p1.length > 0) fail(`ticket_invalid doesn't match its schema: ${p1.join("; ")}`);
      if (ctx.config.unlisted_action) {
        const denied = await ctx.send(ctx.config.unlisted_action, action);
        const p2 = schemaProblems("denied", denied.json);
        if (p2.length > 0) fail(`denied doesn't match its schema: ${p2.join("; ")}`);
      }
    },
  },
  {
    id: "responses.configured-origins",
    title:
      "continue_url is built from the configured origin, whatever the request's Host headers say",
    requirements: ["CORE-13"],
    async run(ctx) {
      const action = ctx.action();
      const path = action.path.replace(
        "{resource_id}",
        encodeURIComponent(action.resource_id ?? ""),
      );
      const body = JSON.stringify({ ...(action.body ?? {}), hgk_probe: "origin" });
      const r = await ctx.raw(
        path,
        action.method,
        {
          host: "evil.example",
          "x-forwarded-host": "evil.example",
          forwarded: "host=evil.example;proto=https",
        },
        body,
      );
      const url = r.json?.continue_url;
      if (typeof url !== "string") fail(`No continue_url in the gated response (${r.status})`);
      if (new URL(url as string).origin !== new URL(ctx.config.target.base_url).origin) {
        fail(`continue_url follows the request: ${String(url)}`);
      }
    },
  },
  {
    id: "responses.message-lint",
    title:
      "Messages to agents are addressed to the person, with no model-directed instructions or secrets",
    requirements: ["CORE-14"],
    async run(ctx) {
      const action = ctx.action();
      const gated = await ctx.gate(action);
      const unknown = await ctx.redeem(action, `hitl_${randomBytes(32).toString("base64url")}`);
      const secrets = [...ctx.as.primary.cookies.values()];
      for (const r of [gated, unknown]) {
        const m = r.json?.message_for_user;
        if (typeof m !== "string" || !m.trim()) fail("No message_for_user");
        const text = m as string;
        const hit = MODEL_DIRECTED.exec(text);
        if (hit) fail(`message_for_user is aimed at a model: "${hit[0]}"`);
        if (secrets.some((s) => s.length > 8 && text.includes(s)))
          fail("message_for_user contains a session secret");
      }
    },
  },
  {
    id: "responses.no-user-text-in-message",
    title: "User-controlled text never reaches the message to the agent",
    requirements: ["CORE-14"],
    async run(ctx) {
      const action =
        ctx.config.gated_actions.find((a) => a.state_change) ??
        skip("No gated action has a state_change configured");
      const marker = `hgk${randomBytes(6).toString("hex")}`;
      const change = await ctx.send(action.state_change!, action, ctx.as.primary, marker);
      if (change.status >= 300) fail(`The state_change request gave ${change.status}`);
      const g = await ctx.gate(action);
      if (JSON.stringify(g.json).includes(marker))
        fail("User-controlled text appears in the gated response");
    },
  },
];

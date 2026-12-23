// Gated actions performed as MCP tool calls (config: mcp): the reply the tests read.
import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../src/config/load.ts";
import { Client, type Reply } from "../src/runner/http.ts";
import { argumentsFor, parseRpc, replyOf } from "../src/runner/mcp.ts";
import { readFileSync } from "node:fs";

const sample = readFileSync(new URL("../hgk.config.sample.yaml", import.meta.url), "utf8");
const mcp = parseConfig(sample).mcp!;
const action = parseConfig(sample).gated_actions[0]!;

const http = (status: number, text: string): Reply => ({
  status,
  headers: new Headers(),
  text,
  json: null,
});
const sse = (result: object) =>
  `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`;

describe("parseRpc", () => {
  it("reads an event stream and plain JSON", () => {
    expect(parseRpc(sse({ a: 1 }))?.result).toEqual({ a: 1 });
    expect(parseRpc('{"result":{"a":2}}')?.result).toEqual({ a: 2 });
    expect(parseRpc("not json")).toBeNull();
  });
});

describe("replyOf", () => {
  const result = (structuredContent: object, isError = false) =>
    replyOf(http(200, sse({ structuredContent, isError })), 403);

  it("gives the gated response the service's gated status", () => {
    const r = result({ status: "requires_human_approval", ticket_id: "t" });
    expect(r.status).toBe(403);
    expect(r.json?.ticket_id).toBe("t");
  });
  it("keeps denied, rate_limited and ticket_invalid", () => {
    expect(result({ status: "denied" }, true).status).toBe(403);
    expect(result({ status: "rate_limited" }, true).status).toBe(429);
    expect(result({ status: "ticket_invalid", reason: "wrong_session" }, true)).toMatchObject({
      status: 409,
      json: { reason: "wrong_session" },
    });
  });
  it("is a 400 for another tool error and a 200 for a result that ran", () => {
    expect(result({ error: "x" }, true).status).toBe(400);
    expect(result({ application: {} }).status).toBe(200);
  });
  it("passes an HTTP refusal through untouched", () => {
    expect(replyOf(http(401, '{"error":"invalid_token"}'), 403).status).toBe(401);
  });
});

describe("argumentsFor", () => {
  it("fills in the resource and adds the ticket argument", () => {
    expect(argumentsFor(mcp, action, "hitl_x")).toEqual({
      name: "pay_invoice",
      args: { invoice_id: "INV-2041", hitl_ticket_id: "hitl_x" },
    });
  });
  it("is null for an action with no tool", () => {
    expect(argumentsFor(mcp, { ...action, name: "other" })).toBeNull();
  });
});

describe("config and client", () => {
  it("refuses a tool for an action that isn't gated", () => {
    const text = sample.replace("    pay_invoice: { name:", "    nope: { name:");
    expect(() => parseConfig(text)).toThrow(ConfigError);
    expect(() => parseConfig(text)).toThrow(/mcp\.tools\.nope/);
  });
  it("knows a bearer client from a session client", () => {
    expect(new Client("http://x", { authorization: "Bearer t" }).bearer).toBe(true);
    expect(new Client("http://x").bearer).toBe(false);
  });
});

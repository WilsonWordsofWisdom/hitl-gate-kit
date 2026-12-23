// A gated action performed as an MCP tool call, for services whose bearer tokens work at an MCP
// endpoint (config: mcp). Calls are stateless JSON-RPC over HTTP, and the tool's result is
// turned into the Reply the same request would have got from the service's REST route, so the
// tests read one shape whichever way the request went.
import type { GatedAction, HgkConfig } from "../config/load.ts";
import type { Client, Reply } from "./http.ts";

type Mcp = NonNullable<HgkConfig["mcp"]>;

const PROTOCOL_VERSION = "2025-11-25";

/** The JSON-RPC response in an HTTP body: plain JSON, or the last message of an event stream. */
export function parseRpc(text: string): Record<string, unknown> | null {
  const lines = text.trimStart().startsWith("{")
    ? [text]
    : text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5));
  for (const line of lines.reverse()) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      // not JSON: try the previous line
    }
  }
  return null;
}

/**
 * A tool result as the REST reply it stands for: the gated response keeps the service's gated
 * status, `denied`, `rate_limited` and `ticket_invalid` keep theirs (403, 429, 409), another
 * tool error is a 400, anything else a 200. The JSON is the tool's structured content.
 */
export function replyOf(http: Reply, gatedStatus: number): Reply {
  if (http.status !== 200) return http;
  const result = parseRpc(http.text)?.result as
    { structuredContent?: Record<string, unknown>; isError?: boolean } | undefined;
  const json = result?.structuredContent ?? null;
  const byStatus: Record<string, number> = {
    requires_human_approval: gatedStatus,
    denied: 403,
    rate_limited: 429,
    ticket_invalid: 409,
  };
  const status = byStatus[String(json?.status)] ?? (result?.isError ? 400 : 200);
  return { ...http, status, json };
}

/** Calls a tool as `by` (a client carrying a bearer token). */
export async function callTool(
  by: Client,
  mcp: Mcp,
  name: string,
  args: Record<string, unknown>,
  gatedStatus: number,
): Promise<Reply> {
  const http = await by.send(mcp.path, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
    },
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  return replyOf(http, gatedStatus);
}

/** The arguments of an action's tool, with {resource_id} filled in, and the ticket if given. */
export function argumentsFor(
  mcp: Mcp,
  action: GatedAction,
  ticketId?: string,
): { name: string; args: Record<string, unknown> } | null {
  const tool = mcp.tools[action.name];
  if (!tool) return null;
  const filled = JSON.parse(
    JSON.stringify(tool.arguments ?? {}).replaceAll("{resource_id}", action.resource_id ?? ""),
  ) as Record<string, unknown>;
  if (ticketId) filled[mcp.ticket_argument ?? "hitl_ticket_id"] = ticketId;
  return { name: tool.name, args: filled };
}

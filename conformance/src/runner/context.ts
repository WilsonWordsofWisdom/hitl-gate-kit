// What every test gets: the config, a signed-in client per test account (each its
// own requester session), the test-mode hooks, the approver driver, and helpers.
import type { GatedAction, HgkConfig } from "../config/load.ts";
import type { AccountCredentials, Driver } from "../drivers/driver.ts";
import { Client, type Reply, type Send } from "./http.ts";

export class TestFailure extends Error {}
export class TestSkipped extends Error {}

export const fail = (reason: string): never => {
  throw new TestFailure(reason);
};
export const skip = (reason: string): never => {
  throw new TestSkipped(reason);
};

export interface Context {
  config: HgkConfig;
  driver: Driver;
  accounts: { primary: AccountCredentials; secondary: AccountCredentials };
  as: { primary: Client; secondary: Client };
  hook(path: string, init?: Send): Promise<Reply>;
  gatedStatus: number;
  /** Sends a gated action as a requester; query and extra headers are optional. */
  request(
    action: GatedAction,
    by?: Client,
    init?: { body?: object | string; headers?: Record<string, string>; query?: string },
  ): Promise<Reply>;
  /** Approves the ticket in a gated response through the driver, then waits until the requester sees it approved. */
  approve(gated: Reply, by?: Client, account?: AccountCredentials): Promise<void>;
}

export function makeContext(
  config: HgkConfig,
  driver: Driver,
  accounts: Context["accounts"],
  as: Context["as"],
  testKey: string,
): Context {
  const hooks = new Client(config.target.base_url);
  const path = (a: GatedAction) =>
    a.path.replace("{resource_id}", encodeURIComponent(a.resource_id ?? ""));
  const ctx: Context = {
    config,
    driver,
    accounts,
    as,
    gatedStatus: config.gate.status ?? 403,
    hook: (p, init = {}) =>
      hooks.send(p, { ...init, headers: { ...init.headers, "hgk-test-key": testKey } }),
    request: (action, by = as.primary, init = {}) =>
      by.send(`${path(action)}${init.query ? `?${init.query}` : ""}`, {
        method: action.method,
        body: init.body ?? action.body ?? {},
        ...(init.headers ? { headers: init.headers } : {}),
      }),
    async approve(gated, by = as.primary, account = accounts.primary) {
      const continueUrl = gated.json?.continue_url;
      const poll = (gated.json?.resume as { poll?: string } | undefined)?.poll;
      if (typeof continueUrl !== "string" || typeof poll !== "string")
        fail("The gated response has no continue_url or resume.poll");
      await driver.approve(account, continueUrl as string);
      const deadline =
        Date.now() +
        (config.approver.driver === "manual"
          ? (config.approver.manual_timeout_seconds ?? 300) * 1000
          : 15_000);
      while (Date.now() < deadline) {
        const status = await by.send(poll as string);
        if (status.json?.state === "approved") return;
        if (status.json?.state && status.json.state !== "pending")
          fail(`The ticket became ${JSON.stringify(status.json.state)}, not approved`);
        await new Promise((r) => setTimeout(r, 250));
      }
      fail("The ticket wasn't approved in time");
    },
  };
  return ctx;
}

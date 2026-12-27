// The CSRF token a signed-in session sends on state-changing requests (config: csrf).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../src/config/load.ts";
import { Client, csrfFromHtml } from "../src/runner/http.ts";
import { readFileSync } from "node:fs";

const sample = readFileSync(new URL("../hgk.config.sample.yaml", import.meta.url), "utf8");

describe("csrfFromHtml", () => {
  it("reads the named meta tag whichever order its attributes come in", () => {
    expect(csrfFromHtml('<meta name="csrf-token" content="abc">', "csrf-token")).toBe("abc");
    expect(csrfFromHtml("<meta content='xyz' name='csrf-token'/>", "csrf-token")).toBe("xyz");
  });
  it("ignores other meta tags and pages without one", () => {
    expect(csrfFromHtml('<meta name="viewport" content="a">', "csrf-token")).toBeNull();
    expect(csrfFromHtml("<html></html>", "csrf-token")).toBeNull();
  });
});

describe("config csrf", () => {
  it("is in the sample, and needs a page", () => {
    expect(parseConfig(sample).csrf?.page).toBe("/");
    expect(() => parseConfig(sample.replace("  page: / #", "  # page: / #"))).toThrow(ConfigError);
  });
});

describe("Client.csrfToken", () => {
  let server: Server;
  afterEach(() => server?.close());

  it("fetches the page once per session and again when the cookies change", async () => {
    let hits = 0;
    server = createServer((req, res) => {
      hits++;
      const sid = /sid=(\w+)/.exec(req.headers.cookie ?? "")?.[1] ?? "none";
      res.setHeader("content-type", "text/html");
      res.end(`<meta name="csrf-token" content="token-for-${sid}">`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const client = new Client(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    client.cookies.set("sid", "one");
    expect(await client.csrfToken("/", "csrf-token")).toBe("token-for-one");
    expect(await client.csrfToken("/", "csrf-token")).toBe("token-for-one");
    expect(hits).toBe(1);
    client.cookies.set("sid", "two");
    expect(await client.csrfToken("/", "csrf-token")).toBe("token-for-two");
    expect(hits).toBe(2);
  });
});

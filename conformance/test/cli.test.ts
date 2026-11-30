// The check-config command: exit codes and messages.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";

const sample = readFileSync(new URL("../hgk.config.sample.yaml", import.meta.url), "utf8");
const ENV = [
  "HGK_PRIMARY_USERNAME",
  "HGK_PRIMARY_PASSWORD",
  "HGK_SECONDARY_USERNAME",
  "HGK_SECONDARY_PASSWORD",
  "HGK_TEST_KEY",
];

function writeConfig(text: string) {
  const file = join(mkdtempSync(join(tmpdir(), "hgk-")), "hgk.config.yaml");
  writeFileSync(file, text);
  return file;
}

let errors: string[];
beforeEach(() => {
  errors = [];
  vi.spyOn(console, "error").mockImplementation((m: string) => void errors.push(m));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  for (const n of ENV) vi.stubEnv(n, "set-for-test");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("check-config", () => {
  it("exits 0 for a valid config with its variables set", async () => {
    expect(await main(["check-config", "--config", writeConfig(sample)])).toBe(0);
  });

  it("exits 1 and explains an invalid config", async () => {
    const file = writeConfig(sample.replace("environment: test", "environment: live"));
    expect(await main(["check-config", "--config", file])).toBe(1);
    expect(errors.join()).toMatch(/is not a valid HGK config:[\s\S]*target\.environment/);
  });

  it("exits 1 for production without --allow-production", async () => {
    const file = writeConfig(sample.replace("environment: test", "environment: production"));
    expect(await main(["check-config", "--config", file])).toBe(1);
    expect(errors.join()).toMatch(/Refusing to run/);
    expect(await main(["check-config", "--config", file, "--allow-production"])).toBe(0);
  });

  it("exits 1 naming unset variables", async () => {
    vi.stubEnv("HGK_SECONDARY_PASSWORD", "");
    expect(await main(["check-config", "--config", writeConfig(sample)])).toBe(1);
    expect(errors.join()).toMatch(/accounts\.secondary\.password_env/);
  });

  it("exits 1 for a missing file", async () => {
    expect(await main(["check-config", "--config", "/nonexistent/hgk.config.yaml"])).toBe(1);
    expect(errors.join()).toMatch(/can't be read/);
  });

  it("exits 2 for usage errors", async () => {
    expect(await main([])).toBe(2);
    expect(await main(["check-config"])).toBe(2);
    expect(await main(["check-config", "--config", "x", "--unknown"])).toBe(2);
  });
});

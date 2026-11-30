// The command never prints a credential, in any outcome. Runs the real command in
// a child process with known secret values and searches everything it prints.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;
const sample = readFileSync(new URL("../hgk.config.sample.yaml", import.meta.url), "utf8");

// Distinctive values that must never appear in output.
const SECRETS = {
  HGK_PRIMARY_USERNAME: "user-a-7Qx2",
  HGK_PRIMARY_PASSWORD: "pw-a-Zk81vT",
  HGK_SECONDARY_USERNAME: "user-b-4Hn9",
  HGK_SECONDARY_PASSWORD: "pw-b-Mq63wR",
  HGK_TEST_KEY: "test-key-Wp47sL",
};
const IN_CONFIG = "pw-in-config-Yd52"; // a credential wrongly written into the config

function run(config: string, args: string[] = [], env: Record<string, string> = SECRETS) {
  const file = join(mkdtempSync(join(tmpdir(), "hgk-")), "hgk.config.yaml");
  writeFileSync(file, config);
  const r = spawnSync(process.execPath, [CLI, "check-config", "--config", file, ...args], {
    env: { PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function expectNoSecrets(out: string) {
  for (const value of [...Object.values(SECRETS), IN_CONFIG]) expect(out).not.toContain(value);
}

const scenarios: [string, string, string[], Record<string, string>?][] = [
  ["valid config", sample, []],
  ["invalid config", sample.replace("environment: test", "environment: live"), []],
  [
    "some variables unset",
    sample,
    [],
    {
      HGK_PRIMARY_USERNAME: SECRETS.HGK_PRIMARY_USERNAME,
      HGK_PRIMARY_PASSWORD: SECRETS.HGK_PRIMARY_PASSWORD,
    },
  ],
  ["production refused", sample.replace("environment: test", "environment: production"), []],
  [
    "production allowed",
    sample.replace("environment: test", "environment: production"),
    ["--allow-production"],
  ],
  [
    "credential written into the config",
    sample.replace("password_env: HGK_PRIMARY_PASSWORD", `password: ${IN_CONFIG}`),
    [],
  ],
  [
    "credential on a line with a YAML error",
    sample.replace("password_env: HGK_PRIMARY_PASSWORD }", `password: ${IN_CONFIG} ]`),
    [],
  ],
  [
    "credential in the base URL",
    sample.replace("http://localhost:8080", `https://admin:${IN_CONFIG}@test.example.org`),
    [],
  ],
  [
    "credential in the base URL of a production target",
    sample
      .replace("http://localhost:8080", `https://admin:${IN_CONFIG}@test.example.org`)
      .replace("environment: test", "environment: production"),
    ["--allow-production"],
  ],
];

describe("check-config never prints credentials", () => {
  for (const [name, config, args, env] of scenarios) {
    it(name, () => {
      const { out } = run(config, args, env);
      expect(out.length).toBeGreaterThan(0);
      expectNoSecrets(out);
    });
  }

  it("refuses credentials in the base URL", () => {
    const { code, out } = run(
      sample.replace("http://localhost:8080", `https://admin:${IN_CONFIG}@test.example.org`),
    );
    expect(code).toBe(1);
    expect(out).toMatch(/target\.base_url/);
  });

  it("still names unset variables, which is what CodeQL flagged", () => {
    const { code, out } = run(sample, [], {});
    expect(code).toBe(1);
    expect(out).toContain("HGK_SECONDARY_PASSWORD");
  });
});

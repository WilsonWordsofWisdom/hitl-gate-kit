// hgk.config.yaml loading (K3 step 1) and the production guard (K3 step 4).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, missingEnv, parseConfig } from "../src/config/load.ts";
import { ProductionRefused, checkProductionGuard } from "../src/config/production-guard.ts";

const sample = readFileSync(new URL("../hgk.config.sample.yaml", import.meta.url), "utf8");

function problemsOf(text: string): string[] {
  try {
    parseConfig(text);
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
  throw new Error("expected the config to be refused");
}

describe("parseConfig", () => {
  it("accepts the sample config", () => {
    const config = parseConfig(sample);
    expect(config.target.environment).toBe("test");
    expect(config.gated_actions[0]?.name).toBe("pay_invoice");
  });

  it("reports a YAML syntax error with its line", () => {
    const [problem] = problemsOf("version: 1\ntarget: [unclosed\n");
    expect(problem).toMatch(/^line \d+, column \d+: /);
  });

  it("refuses duplicate keys", () => {
    expect(problemsOf(`${sample}\nversion: 1\n`).join()).toMatch(/unique|duplicate/i);
  });

  it("names the field that is wrong and the values allowed", () => {
    const problems = problemsOf(sample.replace("driver: webauthn-virtual", "driver: sms-code"));
    expect(problems).toContain('approver.driver: must be one of "webauthn-virtual", "manual"');
  });

  it("lists every problem at once", () => {
    const text = sample
      .replace("environment: test", "environment: live")
      .replace("path: /login", "path: login");
    const problems = problemsOf(text);
    expect(problems.some((p) => p.startsWith("target.environment:"))).toBe(true);
    expect(problems.some((p) => p.startsWith("sign_in.path:"))).toBe(true);
  });

  it("refuses a credential written into the config, and says how to supply it", () => {
    const problems = problemsOf(
      sample.replace("password_env: HGK_PRIMARY_PASSWORD", "password: x"),
    );
    expect(problems.join()).toMatch(/accounts\.primary: unknown field "password".*_env/);
  });

  it("refuses plain http except for localhost", () => {
    const remote = sample.replace("http://localhost:8080", "http://test.example.org");
    expect(problemsOf(remote).join()).toMatch(/must use https/);
    expect(() =>
      parseConfig(sample.replace("http://localhost:8080", "https://test.example.org")),
    ).not.toThrow();
  });

  it("refuses a base URL with a path", () => {
    expect(
      problemsOf(sample.replace("http://localhost:8080", "http://localhost:8080/app")).join(),
    ).toMatch(/target\.base_url/);
  });
});

describe("missingEnv", () => {
  it("names the config fields whose variable is unset, never values", () => {
    const config = parseConfig(sample);
    expect(missingEnv(config, { HGK_PRIMARY_USERNAME: "a", HGK_PRIMARY_PASSWORD: "b" })).toEqual([
      "accounts.secondary.username_env",
      "accounts.secondary.password_env",
      "hooks.test_key_env",
    ]);
  });
});

describe("production guard", () => {
  const production = parseConfig(sample.replace("environment: test", "environment: production"));

  it("refuses a target marked as production", () => {
    expect(() => checkProductionGuard(production, false)).toThrow(ProductionRefused);
  });

  it("runs against production only with the explicit flag", () => {
    expect(() => checkProductionGuard(production, true)).not.toThrow();
  });

  it("doesn't get in the way of test and staging", () => {
    expect(() => checkProductionGuard(parseConfig(sample), false)).not.toThrow();
    const staging = parseConfig(sample.replace("environment: test", "environment: staging"));
    expect(() => checkProductionGuard(staging, false)).not.toThrow();
  });
});

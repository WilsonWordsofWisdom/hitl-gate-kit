// Runs the catalogue against a target (implementation plan K3 step 1): signs in the
// two test accounts, enrols their passkeys, runs each test, and works out the
// highest HGK level met. A run that can't start says so instead of failing tests.
import { CATALOGUE } from "../catalogue/index.ts";
import type { TestCase } from "../catalogue/types.ts";
import type { HgkConfig } from "../config/load.ts";
import { missingEnv } from "../config/load.ts";
import type { AccountCredentials, Driver } from "../drivers/driver.ts";
import { ManualDriver } from "../drivers/manual.ts";
import { WebAuthnVirtualDriver } from "../drivers/webauthn-virtual.ts";
import { REQUIREMENTS, requiredFor, type Level } from "../requirements.ts";
import { Redactor, recording, type Evidence } from "./evidence.ts";
import { TestFailure, TestNotApplicable, TestSkipped, makeContext } from "./context.ts";
import { Client, csrfPolicy } from "./http.ts";

export type Status = "pass" | "fail" | "skip" | "n/a";

export interface TestResult {
  id: string;
  title: string;
  requirements: string[];
  status: Status;
  reason?: string;
  ms: number;
  /** The test's HTTP exchanges, redacted (HTTP from the browser isn't included). */
  evidence?: Evidence;
}

export type RequirementStatus = Status | "not_tested";

export interface RunResult {
  started: true;
  tests: TestResult[];
  requirements: Record<string, RequirementStatus>;
  /** Highest level whose requirements all passed; 0 if none. */
  level: 0 | Level;
  /** Per level, the requirements that stop it: failed, skipped or not tested. */
  blockers: Record<Level, string[]>;
  /** Choices the specification allows but doesn't recommend, shown in the report. */
  warnings: string[];
}

export interface NotStarted {
  started: false;
  error: string;
}

export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  driver?: Driver;
  catalogue?: TestCase[];
  onResult?: (r: TestResult) => void;
}

export async function runSuite(
  config: HgkConfig,
  o: RunOptions = {},
): Promise<RunResult | NotStarted> {
  const env = o.env ?? process.env;
  const missing = missingEnv(config, env);
  if (missing.length > 0)
    return {
      started: false,
      error: `The environment variables these config fields name aren't set: ${missing.join(", ")}`,
    };
  const account = (name: "primary" | "secondary"): AccountCredentials => ({
    name,
    username: env[config.accounts[name].username_env] ?? "",
    password: env[config.accounts[name].password_env] ?? "",
  });
  const accounts = { primary: account("primary"), secondary: account("secondary") };
  const testKey = env[config.hooks.test_key_env] ?? "";
  // Secrets the run knows, removed from evidence and reasons wherever they appear.
  const redactor = new Redactor(
    [
      accounts.primary.password,
      accounts.secondary.password,
      testKey,
      ...Object.values(config.tokens ?? {}).map((name) => env[name] ?? ""),
    ],
    [config.sign_in.password_field],
  );

  // The requesters: one signed-in session per test account.
  const as = {
    primary: new Client(config.target.base_url, {}, csrfPolicy(config)),
    secondary: new Client(config.target.base_url, {}, csrfPolicy(config)),
  };
  for (const name of ["primary", "secondary"] as const) {
    let ok: boolean;
    try {
      ok = await as[name].signIn(config.sign_in.path, {
        [config.sign_in.username_field]: accounts[name].username,
        [config.sign_in.password_field]: accounts[name].password,
      });
    } catch (err) {
      return {
        started: false,
        error: `Target unreachable: ${(err as Error).message} (target.base_url ${config.target.base_url})`,
      };
    }
    if (!ok)
      return {
        started: false,
        error: `The ${name} test account couldn't sign in at ${config.sign_in.path}`,
      };
  }

  const driver =
    o.driver ??
    (config.approver.driver === "manual"
      ? new ManualDriver(config)
      : new WebAuthnVirtualDriver(config));
  const ctx = makeContext(config, driver, accounts, as, testKey, env);
  try {
    const policy = await ctx.hook(config.hooks.policy_export);
    if (policy.status !== 200) {
      return {
        started: false,
        error: `Test-mode hooks not reachable (${config.hooks.policy_export} gave ${policy.status}); check test mode and the test key`,
      };
    }
    const warnings = policyWarnings(policy.json);
    // Each account's first passkey, enrolled with a code as a person would (APR-5).
    // Resetting first lets the suite run again against the same environment.
    for (const name of ["primary", "secondary"] as const) {
      if (config.hooks.reset) {
        const reset = await ctx.hook(config.hooks.reset, {
          body: { username: accounts[name].username },
        });
        if (reset.status >= 300) {
          return {
            started: false,
            error: `The reset hook gave ${reset.status} for the ${name} account`,
          };
        }
      }
      const code = await ctx.hook(config.hooks.enrolment_code, {
        body: { username: accounts[name].username },
      });
      if (code.status !== 200 || typeof code.json?.code !== "string") {
        return {
          started: false,
          error: `The enrolment-code hook gave ${code.status} for the ${name} account`,
        };
      }
      try {
        await driver.enrol(accounts[name], code.json.code);
      } catch (err) {
        return { started: false, error: (err as Error).message };
      }
    }

    const tests: TestResult[] = [];
    // An observe-mode run checks only observe mode: other tests would see gated actions run.
    const catalogue =
      o.catalogue ??
      (config.gate.observe_mode ? CATALOGUE.filter((t) => t.id.startsWith("modes.")) : CATALOGUE);
    for (const t of catalogue) {
      const start = Date.now();
      let status: Status = "pass";
      let reason: string | undefined;
      const { error, evidence } = await recording(redactor, () => t.run(ctx));
      if (error !== undefined) {
        const err = error;
        status =
          err instanceof TestSkipped ? "skip" : err instanceof TestNotApplicable ? "n/a" : "fail";
        reason =
          err instanceof TestFailure ||
          err instanceof TestSkipped ||
          err instanceof TestNotApplicable
            ? err.message
            : `Error: ${(err as Error).message}`;
        reason = redactor.text(reason);
      }
      // Clean up so the next test starts afresh: failures off, no leftover tickets.
      if (config.hooks.inject) await ctx.hook(config.hooks.inject, { method: "DELETE" });
      if (config.hooks.reset) {
        for (const a of [accounts.primary, accounts.secondary]) {
          await ctx.hook(config.hooks.reset, { body: { username: a.username, scope: "tickets" } });
        }
      }
      const result: TestResult = {
        id: t.id,
        title: t.title,
        requirements: t.requirements,
        status,
        ms: Date.now() - start,
        ...(reason ? { reason } : {}),
        evidence,
      };
      tests.push(result);
      o.onResult?.(result);
    }
    return summarise(tests, warnings);
  } finally {
    await driver.close();
  }
}

/**
 * A requirement fails if any of its tests fails, passes if any passes, is not applicable
 * if all its tests say so (a feature the service doesn't offer), else is skipped or untested.
 */
export function summarise(tests: TestResult[], warnings: string[] = []): RunResult {
  const requirements: Record<string, RequirementStatus> = {};
  for (const id of Object.keys(REQUIREMENTS)) {
    const mine = tests.filter((t) => t.requirements.includes(id));
    requirements[id] = mine.some((t) => t.status === "fail")
      ? "fail"
      : mine.some((t) => t.status === "pass")
        ? "pass"
        : mine.length > 0 && mine.every((t) => t.status === "n/a")
          ? "n/a"
          : mine.length > 0
            ? "skip"
            : "not_tested";
  }
  const blockers = {} as Record<Level, string[]>;
  let level: 0 | Level = 0;
  for (const l of [1, 2, 3] as Level[]) {
    blockers[l] = requiredFor(l).filter(
      (id) => requirements[id] !== "pass" && requirements[id] !== "n/a",
    );
    // Level 3 also needs the MCP profile tests (v0.3), which don't exist yet.
    if (blockers[l].length === 0 && l < 3 && level === l - 1) level = l;
  }
  return { started: true, tests, requirements, level, blockers, warnings };
}

/** Policy values the specification allows but doesn't recommend. */
export function policyWarnings(policy: Record<string, unknown> | null): string[] {
  const attempts = (policy?.gate as { max_failed_attempts?: unknown } | undefined)
    ?.max_failed_attempts;
  // CORE-19: a deployment may choose its limit; above 5 is NOT RECOMMENDED.
  return typeof attempts === "number" && attempts > 5
    ? [
        `CORE-19: the policy allows ${attempts} failed approval attempts per ticket; more than 5 is not recommended (gate.max_failed_attempts)`,
      ]
    : [];
}

/** The terminal verdict line (design.md section 1). */
export function verdictLine(r: RunResult): string {
  const count = (s: Status) => r.tests.filter((t) => t.status === s).length;
  const levels = ([1, 2] as Level[]).map((l) => {
    const failed = r.blockers[l].filter((id) => r.requirements[id] === "fail");
    const open = r.blockers[l].length - failed.length;
    if (r.blockers[l].length === 0) return `Level ${l}: PASS`;
    return `Level ${l}: FAIL (${[failed.length ? failed.join(", ") : "", open ? `${open} not passed yet` : ""].filter(Boolean).join("; ")})`;
  });
  const na = count("n/a") ? `, ${count("n/a")} n/a` : "";
  return `HGK ${levels.join(" · ")} · ${count("pass")} pass, ${count("fail")} fail, ${count("skip")} skip${na}`;
}

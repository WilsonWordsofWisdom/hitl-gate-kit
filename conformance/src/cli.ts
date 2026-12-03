#!/usr/bin/env node
// hgk-conformance command line: check-config checks a config; run runs the suite.
import { parseArgs } from "node:util";
import { ConfigError, loadConfig, missingEnv } from "./config/load.ts";
import { ProductionRefused, checkProductionGuard } from "./config/production-guard.ts";
import { runSuite, verdictLine } from "./runner/run.ts";

const USAGE = `Usage:
  hgk-conformance check-config --config <hgk.config.yaml> [--allow-production]
  hgk-conformance run --config <hgk.config.yaml> [--require-level 1|2] [--allow-production]

check-config checks the config file and the environment variables it names.
run runs the conformance tests against the target's test environment.

Exit codes:
  0  config valid; or the required level is met (without --require-level: no test failed)
  1  config invalid, production refused, required level not met, or a test failed
  2  usage error
  3  the run could not start (target unreachable, sign-in, hooks or enrolment failed)`;

const MARK = { pass: "✓ PASS", fail: "✗ FAIL", skip: "– SKIP", "n/a": "· N/A " } as const;

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        config: { type: "string", short: "c" },
        "allow-production": { type: "boolean", default: false },
        "require-level": { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    console.error(`${(err as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const command = positionals[0];
  const required = values["require-level"];
  if (
    (command !== "check-config" && command !== "run") ||
    !values.config ||
    (required !== undefined && required !== "1" && required !== "2")
  ) {
    console.error(USAGE);
    return 2;
  }

  try {
    const config = loadConfig(values.config);
    checkProductionGuard(config, values["allow-production"]);
    const missing = missingEnv(config);
    if (missing.length > 0) {
      console.error(
        `Config is valid, but the environment variables these fields name aren't set: ${missing.join(", ")}`,
      );
      return 1;
    }
    if (command === "check-config") {
      console.log(
        `Config is valid: ${config.target.base_url} (${config.target.environment}), ` +
          `${config.gated_actions.length} gated action(s), approver driver ${config.approver.driver}.`,
      );
      return 0;
    }
    const result = await runSuite(config, {
      onResult: (t) =>
        console.log(
          `${MARK[t.status]}  ${t.id}  [${t.requirements.join(", ")}]${t.reason ? `  ${t.reason}` : ""}`,
        ),
    });
    if (!result.started) {
      console.error(`Run could not start: ${result.error}`);
      return 3;
    }
    console.log(verdictLine(result));
    if (required) return result.level >= Number(required) ? 0 : 1;
    return result.tests.some((t) => t.status === "fail") ? 1 : 0;
  } catch (err) {
    if (err instanceof ConfigError || err instanceof ProductionRefused) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));

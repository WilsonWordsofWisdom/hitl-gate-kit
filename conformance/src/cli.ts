#!/usr/bin/env node
// hgk-conformance command line: check-config checks a config; run runs the suite.
import { parseArgs } from "node:util";
import { ConfigError, loadConfig, missingEnv } from "./config/load.ts";
import { ProductionRefused, checkProductionGuard } from "./config/production-guard.ts";
import { buildReport, writeReports } from "./report/report.ts";
import { runSuite, verdictLine } from "./runner/run.ts";

const USAGE = `Usage:
  hgk-conformance check-config --config <hgk.config.yaml> [--allow-production]
  hgk-conformance run --config <hgk.config.yaml> [--require-level 1|2] [--report-dir <dir>]
                      [--allow-production]

check-config checks the config file and the environment variables it names.
run runs the conformance tests against the target's test environment.
  --report-dir writes hgk-report.html, hgk-results.json and junit.xml to <dir>,
  also when the run could not start.
  --config defaults to the HGK_CONFIG environment variable (in the Docker image,
  /config/hgk.config.yaml).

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
        "report-dir": { type: "string" },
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
  const configFile = values.config ?? process.env.HGK_CONFIG;
  const required = values["require-level"];
  if (
    (command !== "check-config" && command !== "run") ||
    !configFile ||
    (required !== undefined && required !== "1" && required !== "2")
  ) {
    console.error(USAGE);
    return 2;
  }

  try {
    const config = loadConfig(configFile);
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
    const startedAt = new Date();
    const result = await runSuite(config, {
      onResult: (t) =>
        console.log(
          `${MARK[t.status]}  ${t.id}  [${t.requirements.join(", ")}]${t.reason ? `  ${t.reason}` : ""}`,
        ),
    });
    const reportDir = values["report-dir"];
    if (reportDir) {
      const level = required ? (Number(required) as 1 | 2) : null;
      const files = writeReports(
        reportDir,
        buildReport(config, configFile, startedAt, result, level),
      );
      console.log(`Reports: ${files.join(", ")}`);
    }
    if (!result.started) {
      console.error(`Run could not start: ${result.error}`);
      return 3;
    }
    for (const w of result.warnings) console.log(`⚠ WARNING  ${w}`);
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

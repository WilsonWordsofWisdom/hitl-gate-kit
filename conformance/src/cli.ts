#!/usr/bin/env node
// hgk-conformance command line. K3 step 1 provides check-config; the test run
// (run) arrives with the runner and test catalogue.
import { parseArgs } from "node:util";
import { ConfigError, loadConfig, missingEnv } from "./config/load.ts";
import { ProductionRefused, checkProductionGuard } from "./config/production-guard.ts";

const USAGE = `Usage: hgk-conformance check-config --config <hgk.config.yaml> [--allow-production]

Checks the config file and the environment variables it names. Exit codes:
  0  config is valid
  1  config is invalid, or the target is production without --allow-production
  2  usage error`;

export function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        config: { type: "string", short: "c" },
        "allow-production": { type: "boolean", default: false },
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
  if (positionals[0] !== "check-config" || !values.config) {
    console.error(USAGE);
    return 2;
  }

  try {
    const config = loadConfig(values.config);
    checkProductionGuard(config, values["allow-production"]);
    const missing = missingEnv(config);
    if (missing.length > 0) {
      console.error(
        `Config is valid, but these environment variables aren't set: ${missing.join(", ")}`,
      );
      return 1;
    }
    console.log(
      `Config is valid: ${config.target.base_url} (${config.target.environment}), ` +
        `${config.gated_actions.length} gated action(s), approver driver ${config.approver.driver}.`,
    );
    return 0;
  } catch (err) {
    if (err instanceof ConfigError || err instanceof ProductionRefused) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));

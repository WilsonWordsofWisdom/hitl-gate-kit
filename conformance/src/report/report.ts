// The run's reports (implementation plan K3 step 5; design.md section 1): one data
// model, written as JSON, JUnit XML and a self-contained HTML page.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { HgkConfig } from "../config/load.ts";
import { REQUIREMENTS } from "../requirements.ts";
import type { NotStarted, RunResult } from "../runner/run.ts";
import { html } from "./html.ts";
import { junit } from "./junit.ts";

const SUITE_VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** Format of the JSON report; changes when a field's meaning changes. */
export const REPORT_FORMAT = "hgk-conformance-report/0.1";

export interface Report {
  format: typeof REPORT_FORMAT;
  suite: { name: "hgk-conformance"; version: string };
  target: { base_url: string; environment: string };
  driver: string;
  /** The config file's name (not its path) and the SHA-256 of its bytes. */
  config: { file: string; sha256: string };
  started_at: string;
  duration_ms: number;
  required_level: 1 | 2 | null;
  /** The suite's Docker image, when it ran from one (HGK_IMAGE, set in the image). */
  image?: string;
  /** Each requirement's level, null for optional ones (as in spec/index.md). */
  levels: Record<string, number | null>;
  result: RunResult | NotStarted;
}

export function buildReport(
  config: HgkConfig,
  configFile: string,
  startedAt: Date,
  result: RunResult | NotStarted,
  requiredLevel: 1 | 2 | null,
): Report {
  return {
    format: REPORT_FORMAT,
    suite: { name: "hgk-conformance", version: SUITE_VERSION },
    target: { base_url: config.target.base_url, environment: config.target.environment },
    driver: config.approver.driver,
    config: {
      file: basename(configFile),
      sha256: createHash("sha256").update(readFileSync(configFile)).digest("hex"),
    },
    started_at: startedAt.toISOString(),
    duration_ms: Date.now() - startedAt.getTime(),
    required_level: requiredLevel,
    ...(process.env.HGK_IMAGE ? { image: `${process.env.HGK_IMAGE}:${SUITE_VERSION}` } : {}),
    levels: REQUIREMENTS,
    result,
  };
}

/** The report files' names; .gitignore keeps them out of the repository. */
export const REPORT_FILES = {
  json: "hgk-results.json",
  junit: "junit.xml",
  html: "hgk-report.html",
} as const;

export function writeReports(dir: string, report: Report): string[] {
  mkdirSync(dir, { recursive: true });
  const files: [string, string][] = [
    [REPORT_FILES.json, `${JSON.stringify(report, null, 2)}\n`],
    [REPORT_FILES.junit, junit(report)],
    [REPORT_FILES.html, html(report)],
  ];
  return files.map(([name, text]) => {
    const path = join(dir, name);
    writeFileSync(path, text);
    return path;
  });
}

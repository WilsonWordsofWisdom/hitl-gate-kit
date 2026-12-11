// The reports (K3 step 5): JSON, JUnit XML and HTML for pass, fail, skip and
// could-not-start runs; values from the target are escaped; the page needs nothing external.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "../src/config/load.ts";
import { REPORT_FILES, buildReport, writeReports, type Report } from "../src/report/report.ts";
import { html } from "../src/report/html.ts";
import { junit } from "../src/report/junit.ts";
import { REQUIREMENTS } from "../src/requirements.ts";
import { policyWarnings, summarise, type TestResult } from "../src/runner/run.ts";

const sample = readFileSync(new URL("../hgk.config.sample.yaml", import.meta.url), "utf8");
const configFile = join(mkdtempSync(join(tmpdir(), "hgk-report-")), "hgk.config.yaml");
writeFileSync(configFile, sample);
const config = parseConfig(sample);

const INJECTED = `</script><img src=x onerror=alert(1)>"&'`;
const t = (id: string, requirements: string[], status: TestResult["status"], reason?: string) => ({
  id,
  title: `${id} title`,
  requirements,
  status,
  ms: 12,
  ...(reason ? { reason } : {}),
});

/** Every requirement passes, then each case changes one test. */
const allPass = Object.keys(REQUIREMENTS).map((id) => t(`test.${id}`, [id], "pass"));
const withOne = (id: string, status: TestResult["status"], reason: string) =>
  allPass.map((x) => (x.requirements[0] === id ? t(x.id, [id], status, reason) : x));

const report = (result: Report["result"], level: 1 | 2 | null = 1) =>
  buildReport(config, configFile, new Date(Date.now() - 65_000), result, level);

const RUNS = {
  pass: report(summarise(allPass)),
  fail: report(summarise(withOne("CORE-15", "fail", `Not rate limited ${INJECTED}`))),
  skip: report(summarise(withOne("CORE-9", "skip", "tokens isn't configured"))),
  notStarted: report({ started: false, error: `Target unreachable: ECONNREFUSED ${INJECTED}` }),
};

describe("the JSON report", () => {
  it("holds the run, the config's name and hash, never its path", () => {
    const r = RUNS.fail;
    expect(r.config.file).toBe("hgk.config.yaml");
    expect(r.config.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(r)).not.toContain(tmpdir());
    expect(r.duration_ms).toBeGreaterThanOrEqual(65_000);
    expect(r.result.started && r.result.level).toBe(1);
  });

  it("writes all three files", () => {
    const dir = mkdtempSync(join(tmpdir(), "hgk-out-"));
    const files = writeReports(dir, RUNS.skip);
    expect(files.map((f) => f.slice(dir.length + 1)).sort()).toEqual(
      Object.values(REPORT_FILES).sort(),
    );
    const back = JSON.parse(readFileSync(join(dir, REPORT_FILES.json), "utf8")) as Report;
    expect(back.result.started && back.result.requirements["CORE-9"]).toBe("skip");
  });
});

describe("the JUnit report", () => {
  it("counts failures and skips, and escapes the target's text", () => {
    const x = junit(RUNS.fail);
    expect(x).toMatch(/tests="\d+" failures="1" errors="0" skipped="0"/);
    expect(x).toContain("<failure message=");
    expect(x).not.toContain("<img");
    expect(junit(RUNS.skip)).toMatch(/failures="0" errors="0" skipped="1"/);
  });

  it("reports a run that couldn't start as one error", () => {
    const x = junit(RUNS.notStarted);
    expect(x).toMatch(/tests="1" failures="0" errors="1"/);
    expect(x).toContain("ECONNREFUSED");
  });
});

describe("the HTML report", () => {
  it("shows the verdict for each kind of run", () => {
    expect(html(RUNS.pass)).toContain(">HGK Level 2<");
    expect(html(RUNS.fail)).toMatch(
      />HGK Level 1<[\s\S]*Level 2 not achieved: <a href="#req-CORE-15">CORE-15<\/a> failed/,
    );
    expect(html(RUNS.skip)).toMatch(
      />Not conformant<[\s\S]*<a href="#req-CORE-9">CORE-9<\/a> skipped[\s\S]*Required level \(1\) not met/,
    );
    const ns = html(RUNS.notStarted);
    expect(ns).toContain("Run could not start");
    expect(ns).toContain("This is not a pass");
    expect(ns).not.toContain("<script>");
  });

  it("escapes everything from the run", () => {
    for (const r of [RUNS.fail, RUNS.notStarted]) {
      const page = html(r);
      expect(page).not.toContain("<img");
      expect(page).toContain("&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;&quot;&amp;&#39;");
    }
  });

  it("shows each test's requests, and how many were left out", () => {
    const exchange = {
      method: "POST",
      url: "/api/invoices/INV-1/pay",
      request: { headers: { cookie: "[redacted]" }, body: `{"amount":"${INJECTED}"}` },
      status: 403,
      response: { headers: { "content-type": "application/json" }, body: "{}" },
      ms: 3,
    };
    const tests = allPass.map((x, i) =>
      i === 0
        ? { ...x, evidence: { exchanges: Array(10).fill(exchange), omitted: 31 } }
        : { ...x, evidence: { exchanges: [], omitted: 0 } },
    );
    const page = html(report(summarise(tests)));
    expect(page).toContain("Requests (41; secrets [redacted])");
    expect(page).toMatch(/POST \/api\/invoices\/INV-1\/pay\ncookie: \[redacted\]/);
    expect(page).toContain("→ 403 (3 ms)");
    expect(page).toContain("… 31 more requests not kept …");
    expect(page).toContain("None from the suite (steps in the browser aren't recorded)");
    expect(page).not.toContain("<img");
  });

  it("shows hidden direction controls instead of applying them", () => {
    const page = html(report(summarise(withOne("APR-10", "fail", "payee Acme \u202edtl"))));
    expect(page).toContain("payee Acme [U+202E]dtl");
    expect(page).not.toContain("\u202e");
  });

  it("gives the command to reproduce the run, with Docker when it ran from the image", () => {
    expect(html(RUNS.fail)).toContain(
      "node src/cli.ts run --config hgk.config.yaml --require-level 1",
    );
    vi.stubEnv("HGK_IMAGE", "ghcr.io/example/hgk-conformance");
    try {
      const r = report(summarise(allPass));
      expect(r.image).toMatch(/^ghcr\.io\/example\/hgk-conformance:\d/);
      expect(html(r)).toMatch(
        /docker run --rm --network host \\\n {2}-v "\$PWD\/hgk.config.yaml:\/config\/hgk.config.yaml:ro"[\s\S]*hgk-conformance:[^ ]+ run --require-level 1/,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("shows policy warnings", () => {
    const r = report(summarise(allPass, policyWarnings({ gate: { max_failed_attempts: 8 } })));
    expect(html(r)).toMatch(/⚠ Warnings[\s\S]*allows 8 failed approval attempts/);
    expect(html(RUNS.pass)).not.toContain("⚠ Warnings");
  });
});

describe("policyWarnings", () => {
  it("warns above 5 failed attempts only (CORE-19)", () => {
    expect(policyWarnings({ gate: { max_failed_attempts: 6 } })).toHaveLength(1);
    expect(policyWarnings({ gate: { max_failed_attempts: 5 } })).toEqual([]);
    expect(policyWarnings({ gate: {} })).toEqual([]);
    expect(policyWarnings(null)).toEqual([]);
  });
});

// HGK_BROWSER_CHANNEL=chrome uses an installed Google Chrome, as the driver does.
const channel = process.env.HGK_BROWSER_CHANNEL;
const launch = () => chromium.launch(channel ? { channel } : {});
const haveBrowser = await launch().then(
  (b) => b.close().then(() => true),
  () => false,
);

describe.skipIf(!haveBrowser)("the HTML report in a browser", () => {
  it("renders, filters and makes no external request", { timeout: 30_000 }, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      const requests: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => requests.push(r.url()));
      await page.setContent(html(RUNS.fail));
      const rows = Object.keys(REQUIREMENTS).length;
      await expect
        .poll(() => page.locator("#shown").textContent())
        .toBe(`Showing ${rows} of ${rows}`);
      await page.getByRole("button", { name: "✗ Fail" }).click();
      expect(await page.locator("#rows tr:not([hidden])").count()).toBe(1);
      expect(await page.locator("#shown").textContent()).toBe(`Showing 1 of ${rows}`);
      await page.getByRole("button", { name: "All" }).click();
      await page.locator("#group").selectOption("Audit");
      expect(await page.locator("#rows tr:not([hidden])").count()).toBe(
        Object.keys(REQUIREMENTS).filter((id) => id.startsWith("AUD-")).length,
      );
      // The failed requirement sorts first.
      expect(await page.locator("#rows tr").first().getAttribute("id")).toBe("req-CORE-15");
      expect(errors).toEqual([]);
      expect(requests).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});

// JUnit XML, for CI systems that show test results: one test case per conformance
// test, grouped by requirement group. A run that couldn't start is one error.
import type { Report } from "./report.ts";

const attr = (s: string) =>
  s
    // XML 1.0 forbids these control characters, even escaped.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] ?? c,
    );

export function junit(report: Report): string {
  const r = report.result;
  const seconds = (ms: number) => (ms / 1000).toFixed(3);
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  const name = `hgk-conformance ${report.target.base_url}`;
  if (!r.started) {
    return `${head}<testsuites name="${attr(name)}" tests="1" failures="0" errors="1" skipped="0" time="${seconds(report.duration_ms)}">
  <testsuite name="hgk-conformance" tests="1" failures="0" errors="1" skipped="0" timestamp="${report.started_at}">
    <testcase classname="run" name="run could not start">
      <error message="${attr(r.error)}"/>
    </testcase>
  </testsuite>
</testsuites>
`;
  }
  const count = (s: string) => r.tests.filter((t) => t.status === s).length;
  const skipped = count("skip") + count("n/a");
  const cases = r.tests.map((t) => {
    const open = `    <testcase classname="${attr(t.id.split(".")[0] ?? "")}" name="${attr(`${t.id} [${t.requirements.join(", ")}]`)}" time="${seconds(t.ms)}"`;
    const reason = attr(t.reason ?? "");
    if (t.status === "fail")
      return `${open}>\n      <failure message="${reason}"/>\n    </testcase>`;
    if (t.status === "skip")
      return `${open}>\n      <skipped message="${reason}"/>\n    </testcase>`;
    if (t.status === "n/a")
      return `${open}>\n      <skipped message="${attr(`not applicable: ${t.reason ?? ""}`)}"/>\n    </testcase>`;
    return `${open}/>`;
  });
  const props = [
    ["hgk.level", String(r.level)],
    ...r.warnings.map((w) => ["hgk.warning", w] as const),
  ]
    .map(([k, v]) => `      <property name="${k}" value="${attr(v ?? "")}"/>`)
    .join("\n");
  const total = r.tests.length;
  return `${head}<testsuites name="${attr(name)}" tests="${total}" failures="${count("fail")}" errors="0" skipped="${skipped}" time="${seconds(report.duration_ms)}">
  <testsuite name="hgk-conformance" tests="${total}" failures="${count("fail")}" errors="0" skipped="${skipped}" timestamp="${report.started_at}">
    <properties>
${props}
    </properties>
${cases.join("\n")}
  </testsuite>
</testsuites>
`;
}

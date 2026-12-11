// The HTML report (design.md section 1, from the signed-off mockup in
// docs/mockups/conformance-report.html): one file, no external requests, rendered
// here so it reads without scripts; the inline script only filters and prints.
// Every value from the run, including the target's replies quoted in reasons, is escaped.
import type { Level } from "../requirements.ts";
import { KEEP_FIRST, type Evidence, type Exchange } from "../runner/evidence.ts";
import type { RequirementStatus, RunResult, Status } from "../runner/run.ts";
import type { Report } from "./report.ts";

// Hidden direction controls (as in APR-10's test data) are shown as [U+202E], so the
// target's text can't reorder what an assessor reads.
const esc = (s: unknown) =>
  String(s)
    .replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
    )
    .replace(
      /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
      (c) => `[U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`,
    );

const LABEL: Record<RequirementStatus, string> = {
  pass: "✓ Pass",
  fail: "✗ Fail",
  skip: "– Skip",
  "n/a": "· N/A",
  not_tested: "○ Not tested",
};
const ORDER: RequirementStatus[] = ["fail", "skip", "not_tested", "n/a", "pass"];
const GROUPS: Record<string, string> = {
  CORE: "Core",
  POL: "Policy",
  APR: "Approver",
  ACT: "Actor",
  AUD: "Audit",
};
const groupOf = (id: string) => GROUPS[id.split("-")[0] ?? ""] ?? "Other";
const chip = (s: RequirementStatus) => `<span class="chip ${chipClass(s)}">${LABEL[s]}</span>`;
const chipClass = (s: RequirementStatus) => (s === "not_tested" || s === "n/a" ? "skip" : s);
const slug = (id: string) => id.replace(/[^A-Za-z0-9-]/g, "");

function duration(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function header(r: Report) {
  const when = `${r.started_at.slice(0, 16).replace("T", " ")} UTC · ${duration(r.duration_ms)}`;
  const required = r.required_level
    ? `Level ${r.required_level} (<code>--require-level ${r.required_level}</code>)`
    : "None";
  const item = (dt: string, dd: string) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`;
  return `<header class="card">
    <h1>HGK conformance report</h1>
    <dl class="meta">
      ${item("Target", `<code>${esc(r.target.base_url)}</code> (${esc(r.target.environment)} environment)`)}
      ${item("Run", esc(when))}
      ${item("Suite", `${esc(r.suite.name)} ${esc(r.suite.version)}`)}
      ${item("Approver driver", `<code>${esc(r.driver)}</code>`)}
      ${item("Config file", `<code>${esc(r.config.file)}</code> · sha256 <code title="${esc(r.config.sha256)}">${esc(r.config.sha256.slice(0, 12))}…</code>`)}
      ${item("Required level", required)}
    </dl>
  </header>`;
}

function verdict(r: Report, x: RunResult) {
  const count = (s: Status) => x.tests.filter((t) => t.status === s).length;
  const next = x.level < 2 ? ((x.level + 1) as Level) : null;
  const link = (id: string) => `<a href="#req-${slug(id)}">${esc(id)}</a>`;
  const WORD: Partial<Record<RequirementStatus, string>> = {
    fail: "failed",
    skip: "skipped",
    not_tested: "not tested",
  };
  // Blockers grouped by status, failures first: "CORE-15 failed; APR-12 skipped".
  const why = next
    ? `Level ${next} not achieved: ${(["fail", "skip", "not_tested"] as const)
        .map((s) => {
          const ids = x.blockers[next].filter((id) => x.requirements[id] === s);
          return ids.length ? `${ids.map(link).join(", ")} ${WORD[s]}` : "";
        })
        .filter(Boolean)
        .join("; ")}.`
    : "";
  const met = r.required_level
    ? x.level >= r.required_level
      ? " Required level met."
      : ` Required level (${r.required_level}) not met.`
    : "";
  const chips = [
    `<span class="chip pass">✓ ${count("pass")} pass</span>`,
    `<span class="chip fail">✗ ${count("fail")} fail</span>`,
    `<span class="chip skip">– ${count("skip")} skip</span>`,
    count("n/a") ? `<span class="chip skip">· ${count("n/a")} n/a</span>` : "",
  ].join("");
  return `<section class="card verdict" aria-labelledby="verdict-h">
      <h2 id="verdict-h" class="label">Verdict</h2>
      <div class="level">${x.level ? `HGK Level ${x.level}` : "Not conformant"}</div>
      <div class="sub">${why}${met}</div>
      <div class="counts">${chips}</div>
    </section>`;
}

function warnings(x: RunResult) {
  if (x.warnings.length === 0) return "";
  return `<section class="card warn" aria-labelledby="warn-h">
      <h2 id="warn-h">⚠ Warnings</h2>
      <p class="muted">Allowed by the specification but not recommended. They don't change the level.</p>
      <ul>${x.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
    </section>`;
}

function levels(x: RunResult) {
  const row = (l: Level) => {
    const b = x.blockers[l];
    if (b.length === 0)
      return `<li><strong>Level ${l}</strong><span class="chip pass">✓ Achieved</span><span class="why">Every Level ${l} requirement passed or doesn't apply</span></li>`;
    const ids = b.map((id) => `<a href="#req-${slug(id)}">${esc(id)}</a>`).join(", ");
    return `<li><strong>Level ${l}</strong><span class="chip fail">✗ Not achieved</span><span class="why">Blocked by ${ids}</span></li>`;
  };
  return `<section class="card" aria-labelledby="levels-h">
      <h2 id="levels-h">Levels</h2>
      <ul class="levels">
        ${row(1)}
        ${row(2)}
        <li><strong>Level 3</strong><span class="chip skip">– Not attempted</span><span class="why">The MCP profile tests come in a later version</span></li>
      </ul>
    </section>`;
}

function requirements(r: Report, x: RunResult) {
  const ids = Object.keys(x.requirements).sort(
    (a, b) =>
      ORDER.indexOf(x.requirements[a] ?? "pass") - ORDER.indexOf(x.requirements[b] ?? "pass"),
  );
  const rows = ids.map((id) => {
    const status = x.requirements[id] ?? "not_tested";
    const level = r.levels[id];
    const tests = x.tests.filter((t) => t.requirements.includes(id));
    const list = tests.length
      ? `<ul class="tests">${tests
          .map(
            (t) => `<li>${chip(t.status)} <code>${esc(t.id)}</code>
            <div>${esc(t.reason ?? t.title)}</div>
            <details><summary>Evidence<span class="sr-only"> for ${esc(t.id)}</span></summary><div class="evidence">
              <h3>Test</h3><pre>${esc(t.title)}</pre>
              <h3>Result</h3><pre>${esc(t.reason ?? "As expected")}</pre>
              <h3>Timing</h3><pre>${t.ms} ms</pre>
              ${exchanges(t.evidence)}
            </div></details></li>`,
          )
          .join("")}</ul>`
      : `<span class="muted">No test in this run</span>`;
    return `<tr id="req-${slug(id)}" data-status="${status}" data-group="${groupOf(id)}">
          <td data-label="Status">${chip(status)}</td>
          <td data-label="Requirement" class="id"><strong>${esc(id)}</strong><div class="muted">${groupOf(id)}</div></td>
          <td data-label="Level">${level ?? "–"}</td>
          <td data-label="Tests">${list}</td></tr>`;
  });
  const present = ORDER.filter((s) => ids.some((id) => x.requirements[id] === s));
  const buttons = [
    `<button type="button" data-status="all" aria-pressed="true">All</button>`,
    ...present.map(
      (s) => `<button type="button" data-status="${s}" aria-pressed="false">${LABEL[s]}</button>`,
    ),
  ].join("");
  const groups = [...new Set(ids.map(groupOf))].map((g) => `<option>${g}</option>`).join("");
  return `<section class="card" aria-labelledby="req-h">
      <h2 id="req-h">Requirements</h2>
      <div class="filters">
        <div class="seg" role="group" aria-label="Filter by status">${buttons}</div>
        <label>Group <select id="group"><option value="all">All groups</option>${groups}</select></label>
        <span class="muted" id="shown" aria-live="polite">Showing ${ids.length} of ${ids.length}</span>
      </div>
      <table>
        <thead><tr><th scope="col">Status</th><th scope="col">Requirement</th><th scope="col">Level</th><th scope="col">Tests</th></tr></thead>
        <tbody id="rows">${rows.join("")}</tbody>
      </table>
      <p class="empty" id="empty" hidden>No requirements match these filters.</p>
      <p class="muted">Requirement IDs are defined in the HGK specification; <code>spec/index.md</code> lists each one with its tests.</p>
    </section>`;
}

/** An exchange as HTTP-like text: request line, headers, body, then the response. */
function exchangeText(e: Exchange) {
  const lines = (h: Record<string, string>) =>
    Object.entries(h)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
  const part = (head: string, h: Record<string, string>, body?: string) =>
    [head, lines(h), body ? `\n${body}` : ""].filter(Boolean).join("\n");
  return `${part(`${e.method} ${e.url}`, e.request.headers, e.request.body)}\n\n${part(
    `→ ${e.status} (${e.ms} ms)`,
    e.response.headers,
    e.response.body,
  )}`;
}

function exchanges(ev: Evidence | undefined) {
  if (!ev || ev.exchanges.length === 0)
    return `<h3>Requests</h3><pre>None from the suite (steps in the browser aren't recorded)</pre>`;
  const total = ev.exchanges.length + ev.omitted;
  const items = ev.exchanges.map((e) => `<pre>${esc(exchangeText(e))}</pre>`);
  if (ev.omitted)
    items.splice(KEEP_FIRST, 0, `<p class="muted">… ${ev.omitted} more requests not kept …</p>`);
  return `<h3>Requests (${total}; secrets [redacted])</h3>${items.join("")}`;
}

function notStarted(error: string) {
  return `<section class="card verdict error" aria-labelledby="ns-h">
      <h2 id="ns-h" class="label">Verdict</h2>
      <div class="level">Run could not start</div>
      <div class="sub">No tests ran, so no level is claimed. This is not a pass.</div>
      <pre>${esc(error)}</pre>
      <p><strong>Next step:</strong> fix the cause above (the target's test environment, the config or the test accounts), then run the suite again.</p>
    </section>`;
}

function footer(r: Report) {
  const level = r.required_level ? ` --require-level ${r.required_level}` : "";
  const command = r.image
    ? `docker run --rm --network host \\
  -v "$PWD/${esc(r.config.file)}:/config/hgk.config.yaml:ro" \\
  --env-file hgk.env \\
  ${esc(r.image)} run${level}`
    : `node src/cli.ts run --config ${esc(r.config.file)}${level}`;
  const where = r.image
    ? "<code>hgk.env</code> holds the environment variables the config names"
    : "run it from the suite's <code>conformance</code> folder, with the environment variables the config names";
  return `<footer class="card" aria-labelledby="repro-h">
    <h2 id="repro-h">Reproduce this run</h2>
    <pre>${command}</pre>
    <p class="muted">Use the same config file (check its sha256); ${where}. This report is a single file and makes no external requests.</p>
  </footer>`;
}

const STYLE = `
  :root {
    --bg: #fdfbff; --surface: #ffffff; --surface-2: #f3f1f8; --on: #1b1b21; --on-var: #46464f;
    --outline: #c7c5d0; --primary: #5b4b9a;
    --pass: #1b6e2f; --pass-c: #d6f5dc; --fail: #b3261e; --fail-c: #ffdad6; --skip: #55525c; --skip-c: #e7e0ec;
    --warn: #7a5900; --warn-c: #ffefc2;
    --radius: 12px; --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    color-scheme: light dark;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #141218; --surface: #1d1b20; --surface-2: #2b2930; --on: #e6e0e9; --on-var: #cac4d0;
      --outline: #49454f; --primary: #d0bcff;
      --pass: #8fd89c; --pass-c: #0f3d1c; --fail: #ffb4ab; --fail-c: #5c1410; --skip: #cac4d0; --skip-c: #36343b;
      --warn: #f5c96a; --warn-c: #3d2e00;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--on); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 1080px; margin: 0 auto; padding: var(--s5) var(--s4) var(--s6); }
  h1 { font-size: 1.375rem; margin: 0; font-weight: 600; }
  h2 { font-size: 1.125rem; margin: 0 0 var(--s3); font-weight: 600; }
  code, pre { font-family: var(--mono); font-size: 0.875rem; }
  a { color: var(--primary); }
  :focus-visible { outline: 3px solid var(--primary); outline-offset: 2px; }
  .card { background: var(--surface); border: 1px solid var(--outline); border-radius: var(--radius); padding: var(--s5); margin-top: var(--s4); }
  header.card { display: grid; gap: var(--s3); }
  .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s2) var(--s5); margin: 0; }
  .meta div { min-width: 0; }
  .meta dt { font-size: 0.75rem; color: var(--on-var); text-transform: uppercase; letter-spacing: 0.06em; }
  .meta dd { margin: 0; overflow-wrap: anywhere; }
  .verdict { display: grid; gap: var(--s3); }
  .verdict .label { font-size: 0.875rem; color: var(--on-var); text-transform: uppercase; letter-spacing: 0.08em; margin: 0; }
  .verdict .level { font-size: clamp(2rem, 6vw, 3rem); font-weight: 700; line-height: 1.1; }
  .verdict .sub { color: var(--on-var); }
  .counts { display: flex; flex-wrap: wrap; gap: var(--s2); }
  .chip { display: inline-flex; align-items: center; gap: var(--s1); border-radius: 8px; padding: 2px var(--s2); font-size: 0.875rem; font-weight: 600; white-space: nowrap; }
  .chip.pass { background: var(--pass-c); color: var(--pass); }
  .chip.fail { background: var(--fail-c); color: var(--fail); }
  .chip.skip { background: var(--skip-c); color: var(--skip); }
  .warn { background: var(--warn-c); color: var(--warn); border-color: var(--warn); }
  .warn .muted { color: inherit; }
  .levels { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s2); }
  .levels li { display: grid; grid-template-columns: 6rem 9rem 1fr; gap: var(--s3); align-items: baseline; padding: var(--s2) 0; border-top: 1px solid var(--outline); }
  .levels li:first-child { border-top: 0; }
  .levels .chip { justify-self: start; }
  .filters { display: flex; flex-wrap: wrap; gap: var(--s3); align-items: center; margin-bottom: var(--s3); }
  .seg { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--outline); border-radius: 999px; overflow: hidden; }
  .seg button { font: inherit; font-size: 0.875rem; background: transparent; color: var(--on); border: 0; border-left: 1px solid var(--outline); padding: var(--s1) var(--s3); cursor: pointer; min-height: 32px; }
  .seg button:first-child { border-left: 0; }
  .seg button[aria-pressed="true"] { background: var(--surface-2); font-weight: 600; }
  select { font: inherit; font-size: 0.875rem; color: var(--on); background: var(--surface); border: 1px solid var(--outline); border-radius: 8px; padding: var(--s1) var(--s2); min-height: 32px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: var(--s2); border-top: 1px solid var(--outline); }
  th { font-size: 0.75rem; color: var(--on-var); text-transform: uppercase; letter-spacing: 0.06em; border-top: 0; }
  td.id strong { white-space: nowrap; }
  .tests { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s3); }
  .tests div { overflow-wrap: anywhere; }
  details summary { cursor: pointer; color: var(--primary); font-size: 0.875rem; }
  .evidence { margin-top: var(--s2); background: var(--surface-2); border-radius: 8px; padding: var(--s3); display: grid; gap: var(--s2); }
  .evidence pre + pre { border-top: 1px solid var(--outline); padding-top: var(--s2); }
  .evidence pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .evidence h3 { font-size: 0.75rem; margin: 0; color: var(--on-var); text-transform: uppercase; letter-spacing: 0.06em; }
  .empty { color: var(--on-var); padding: var(--s4) 0; }
  .error { border-color: var(--fail); }
  .error pre { background: var(--surface-2); padding: var(--s3); border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
  footer pre { background: var(--surface-2); padding: var(--s3); border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; margin: var(--s2) 0 0; }
  .muted { color: var(--on-var); font-size: 0.875rem; }
  [hidden] { display: none !important; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  @media (max-width: 600px) {
    main { padding: var(--s4) var(--s3) var(--s5); }
    .card { padding: var(--s4); }
    .levels li { grid-template-columns: 5rem 1fr; }
    .levels li .why { grid-column: 1 / -1; }
    table, tbody, tr, td { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    tr { border: 1px solid var(--outline); border-radius: var(--radius); padding: var(--s3); margin-bottom: var(--s3); }
    td { border: 0; padding: var(--s1) 0; }
    td[data-label]::before { content: attr(data-label); display: block; font-size: 0.75rem; color: var(--on-var); text-transform: uppercase; letter-spacing: 0.06em; }
  }
  @media print {
    .filters { display: none; }
    body { background: #fff; color: #000; }
    .card { border-color: #999; break-inside: avoid-page; }
    tr { break-inside: avoid; }
  }`;

// Filters the requirements table and opens every piece of evidence for printing.
const SCRIPT = `
  const rows = [...document.querySelectorAll("#rows tr")];
  let fStatus = "all", fGroup = "all";
  function render() {
    let shown = 0;
    for (const r of rows) {
      const ok = (fStatus === "all" || r.dataset.status === fStatus) && (fGroup === "all" || r.dataset.group === fGroup);
      r.hidden = !ok;
      if (ok) shown++;
    }
    document.getElementById("empty").hidden = shown > 0;
    document.getElementById("shown").textContent = "Showing " + shown + " of " + rows.length;
  }
  document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
    fStatus = b.dataset.status;
    document.querySelectorAll(".seg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    render();
  }));
  document.getElementById("group")?.addEventListener("change", (e) => { fGroup = e.target.value; render(); });
  addEventListener("beforeprint", () => document.querySelectorAll("details").forEach((d) => (d.open = true)));`;

export function html(r: Report): string {
  const x = r.result;
  const body = x.started
    ? `${verdict(r, x)}\n    ${warnings(x)}\n    ${levels(x)}\n    ${requirements(r, x)}`
    : notStarted(x.error);
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>HGK conformance report · ${esc(r.target.base_url)}</title>
<style>${STYLE}
</style>
</head>
<body>
<main>
  ${header(r)}
  ${body}
  ${footer(r)}
</main>
${x.started ? `<script>${SCRIPT}\n</script>` : ""}
</body>
</html>
`;
}

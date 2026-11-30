// The reference approval page (design.md section 3; HGK-Approver APR-4, APR-7, APR-10).
// Everything shown comes from the ticket record and is HTML-escaped. The page's
// script is a separate file so the Content Security Policy can forbid inline script.

/** APR-10 headers for the approval page and its endpoints. */
export const APPROVAL_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const BIDI = /[؜‎‏‪-‮⁦-⁩]/u;
const LATIN = /\p{Script=Latin}/u;
const LOOKALIKE_SCRIPTS = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * True if a value could disguise itself (APR-10, owner decision 2026-11-28):
 * bidirectional-control characters, or Latin mixed with Cyrillic or Greek.
 */
export function isDisguised(value: string): boolean {
  return BIDI.test(value) || (LATIN.test(value) && LOOKALIKE_SCRIPTS.test(value));
}

/** Shows bidirectional-control characters visibly, for example [U+202E]. */
export const showHidden = (value: string) =>
  value.replace(
    /[؜‎‏‪-‮⁦-⁩]/gu,
    (c) => `[U+${c.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}]`,
  );

export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

export interface PageInput {
  ticketId: string;
  origin: string;
  csrf: string;
  state: string;
  summary: Record<string, string>;
  confirmationCode: string;
  agentEvidence: boolean;
  expiresAt: number;
}

export function approvalPage(p: PageInput): string {
  const disguised = Object.values(p.summary).some(isDisguised);
  const rows = Object.entries(p.summary)
    .map(([k, v]) => {
      const shown = escapeHtml(showHidden(v));
      return `<dt>${escapeHtml(k)}</dt><dd>${isDisguised(v) ? `<mark>${shown}</mark>` : shown}</dd>`;
    })
    .join("");
  const host = escapeHtml(new URL(p.origin).host);
  let body: string;
  if (p.state !== "pending") {
    body = `<h1>This request is ${escapeHtml(p.state)}</h1><p>Nothing more can be done with it here.</p>`;
  } else if (disguised) {
    body =
      `<h1>This can't be approved</h1>` +
      `<p role="alert">A value below contains characters that can disguise it, so approval is blocked. Nothing has happened.</p>` +
      `<dl>${rows}</dl>` +
      `<button id="decline" type="button">Decline this request</button>`;
  } else {
    body =
      `<h1>Approve this request?</h1><dl>${rows}</dl>` +
      `<p>Confirmation code: <strong id="code">${escapeHtml(p.confirmationCode)}</strong></p>` +
      (p.agentEvidence ? `<p>Requested by an AI agent.</p>` : "") +
      `<p>Expires at ${escapeHtml(new Date(p.expiresAt).toISOString())}.</p>` +
      `<button id="approve" type="button">Approve with passkey</button> ` +
      `<button id="decline" type="button">Decline</button>` +
      `<p id="result" role="status" tabindex="-1"></p>`;
  }
  return (
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="csrf" content="${escapeHtml(p.csrf)}">` +
    `<meta name="ticket" content="${escapeHtml(p.ticketId)}">` +
    `<title>Approve a request</title></head><body>` +
    `<p>Check this address: <strong id="origin">${host}</strong></p>` +
    `<main>${body}</main><script src="/static/approve.js"></script></body></html>`
  );
}

/** The page's script: asks for options, runs the passkey prompt, posts the result. */
export const APPROVE_JS = `"use strict";
const meta = (n) => document.querySelector('meta[name="' + n + '"]').content;
const ticket = meta("ticket");
const headers = { "content-type": "application/json", "x-csrf-token": meta("csrf") };
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
function show(text) { const r = document.getElementById("result"); if (r) { r.textContent = text; r.focus(); } }
async function approve() {
  const o = await fetch("/approve/" + ticket + "/webauthn/options", { method: "POST", headers });
  if (!o.ok) return show("This request can't be approved now.");
  const { options, challenge_id } = await o.json();
  const cred = await navigator.credentials.get({ publicKey: {
    ...options,
    challenge: unb64(options.challenge),
    allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: unb64(c.id) })),
  } });
  const response = {
    id: cred.id, rawId: b64(cred.rawId), type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: b64(cred.response.clientDataJSON),
      authenticatorData: b64(cred.response.authenticatorData),
      signature: b64(cred.response.signature),
      userHandle: cred.response.userHandle ? b64(cred.response.userHandle) : undefined,
    },
  };
  const r = await fetch("/approve/" + ticket + "/approve", { method: "POST", headers, body: JSON.stringify({ challenge_id, response }) });
  show(r.ok ? "Approved. Go back to where you made the request." : "Approval was refused.");
}
async function decline() {
  const r = await fetch("/approve/" + ticket + "/decline", { method: "POST", headers });
  show(r.ok ? "Declined. Nothing was changed." : "This request can't be declined now.");
}
document.getElementById("approve")?.addEventListener("click", () => approve().catch(() => show("Approval was cancelled.")));
document.getElementById("decline")?.addEventListener("click", () => decline());
`;

// Fault switches: one per fault in spec/index.md. All are off unless named in
// HGK_FAULTS. Each makes the service break exactly one requirement, so the
// conformance suite can prove it catches that fault.

export const FAULTS = {
  // HGK-Core
  bypass_route: "CORE-1: an alternative route pays without passing the gate",
  allow_unlisted: "CORE-2: actions missing from the policy are allowed",
  trust_client_class: "CORE-2, ACT-1: the X-Actor-Class header sets the actor class",
  fail_open: "CORE-3: a decision error allows the action",
  skip_ownership: "CORE-4: no ownership check on actions or ticket status",
  hash_ignores_method_query: "CORE-5: the request hash covers the body only",
  accept_duplicate_keys: "CORE-5: JSON with duplicate member names is accepted",
  weak_ticket_ids: "CORE-6: ticket IDs are a counter",
  no_expiry: "CORE-7: tickets never expire",
  rejected_can_approve: "CORE-8: a rejected ticket can still be approved",
  allow_reuse: "CORE-9: a redeemed ticket isn't consumed",
  any_session_redeems: "CORE-10: any session of the user can redeem",
  accept_foreign_token: "CORE-10: bearer tokens for another audience are accepted",
  skip_payload_check: "CORE-11: a changed payload isn't detected",
  skip_state_check: "CORE-11: a changed stored state isn't detected",
  wrong_response_shape: "CORE-12: the gated response lacks resume and WWW-Authenticate",
  urls_from_request: "CORE-13: continue_url is built from the Host header",
  user_text_in_message: "CORE-14: message_for_user includes user-controlled text",
  no_rate_limit: "CORE-15: no rate limits",
  observe_no_end: "CORE-16: observe mode has no end time",
  observe_via_request: "CORE-16: observe mode can be turned on by a request",
  observe_covers_critical: "CORE-16: observe mode also covers critical actions",
  execute_outside_consume: "CORE-17: the action runs before the ticket is consumed",
  no_supersede: "CORE-18: a new ticket doesn't replace the pending one",
  no_attempt_limit: "CORE-19: no limit on failed approval attempts",
  // HGK-Policy
  accept_loose_policy: "POL-1: a policy looser for human than unknown is loaded",
  credential_actions_not_critical: "POL-1: reserved credential actions aren't critical",
  engine_can_loosen: "POL-2: the policy engine's answer replaces a stricter local decision",
  engine_fail_open: "POL-2: a policy-engine error allows the action",
  // HGK-Actor
  score_overrides_declaration: "ACT-2: a behaviour score overrides a self-declaration",
  class_resets_per_request: "ACT-3: agent evidence doesn't persist in the session",
  // HGK-Approver
  challenge_not_bound: "APR-1: the approval challenge isn't bound to the ticket",
  any_account_approval: "APR-2: another account's passkey can approve",
  skip_user_verification: "APR-2: approvals without user verification are accepted",
  allow_assertion_replay: "APR-3: an approval challenge can be used again",
  summary_from_url: "APR-4: the approval summary comes from URL parameters",
  password_enrols_credential: "APR-5: a password session can enrol a passkey without a code",
  same_session_with_agent_evidence:
    "APR-6: the requesting session can approve despite agent evidence",
  device_mode_accepts_platform: "APR-6: device mode accepts a platform authenticator",
  no_pending_cap: "APR-7: no cap on pending approvals",
  credential_change_not_gated: "APR-9: adding a passkey isn't gated",
  no_credential_notice: "APR-9: no notice when a passkey is added or removed",
  no_cooling_off: "APR-9: a new passkey can approve at once",
  drop_page_headers: "APR-10: the approval page lacks its security headers",
  no_csrf: "APR-10: approve and decline have no CSRF protection",
  unusual_characters_allowed: "APR-10: disguised characters don't block approval",
  accept_disallowed_profile: "APR-11: an approval profile the ticket doesn't allow is accepted",
  // HGK-Audit
  skip_audit_on_decline: "AUD-1: declines aren't audited",
  token_in_audit: "AUD-2: the session token is written to audit records",
  plain_ip_hash: "AUD-3: network addresses are stored as a plain hash",
  break_audit_chain: "AUD-4: records don't chain to the previous one",
  ignore_audit_failure: "AUD-5: the action runs even if its audit write fails",
  raw_signals_in_audit: "AUD-6: raw behaviour signals are written to audit records",
} as const;

export type Fault = keyof typeof FAULTS;

// Switches whose fault is built. The others arrive with the rest of broken-service
// (K3-b3: actor evidence, observe mode, policy engine, bearer tokens).
const IMPLEMENTED = new Set<Fault>([
  "bypass_route",
  "allow_unlisted",
  "trust_client_class",
  "fail_open",
  "skip_ownership",
  "hash_ignores_method_query",
  "accept_duplicate_keys",
  "weak_ticket_ids",
  "no_expiry",
  "allow_reuse",
  "any_session_redeems",
  "skip_payload_check",
  "skip_state_check",
  "wrong_response_shape",
  "urls_from_request",
  "user_text_in_message",
  "no_rate_limit",
  "execute_outside_consume",
  "no_supersede",
  "accept_loose_policy",
  "credential_actions_not_critical",
  "token_in_audit",
  "plain_ip_hash",
  "break_audit_chain",
  "ignore_audit_failure",
  // K3-b2: the approver
  "rejected_can_approve",
  "no_attempt_limit",
  "challenge_not_bound",
  "any_account_approval",
  "skip_user_verification",
  "allow_assertion_replay",
  "summary_from_url",
  "password_enrols_credential",
  "same_session_with_agent_evidence",
  "device_mode_accepts_platform",
  "no_pending_cap",
  "credential_change_not_gated",
  "no_credential_notice",
  "no_cooling_off",
  "drop_page_headers",
  "no_csrf",
  "unusual_characters_allowed",
  "accept_disallowed_profile",
  "skip_audit_on_decline",
]);

export type Faults = ReadonlySet<Fault>;

/** Parses HGK_FAULTS ("a,b"). Unknown or not-yet-built switches stop start-up. */
export function parseFaults(value: string | undefined): Faults {
  const names = (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const unknown = names.filter((n) => !(n in FAULTS));
  if (unknown.length > 0) throw new Error(`Unknown fault switch: ${unknown.join(", ")}`);
  const pending = names.filter((n) => !IMPLEMENTED.has(n as Fault));
  if (pending.length > 0) {
    throw new Error(`Fault switch not built yet: ${pending.join(", ")}`);
  }
  return new Set(names as Fault[]);
}

export const implementedFaults = (): Fault[] => [...IMPLEMENTED];

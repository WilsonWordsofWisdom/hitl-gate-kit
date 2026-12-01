// Approver drivers (implementation plan K3 step 2): how the suite enrols a test
// passkey and approves a ticket as its account holder, the way a person would.
import type { HgkConfig } from "../config/load.ts";

export interface AccountCredentials {
  name: "primary" | "secondary";
  username: string;
  password: string;
}

export interface Driver {
  /** Enrols the account's first passkey with an enrolment code (APR-5). */
  enrol(account: AccountCredentials, enrolmentCode: string): Promise<void>;
  /** Opens the approval page as the account holder and approves (or declines). */
  approve(
    account: AccountCredentials,
    continueUrl: string,
    choice?: "approve" | "decline",
  ): Promise<void>;
  close(): Promise<void>;
  /** Present only on drivers that can run the approver tests' lower-level steps. */
  readonly lab?: WebAuthnLab;
}

export interface LabReply {
  status: number;
  json: Record<string, unknown> | null;
}

/**
 * Lower-level WebAuthn steps for the approver tests, run in the account's own browser
 * page on the target's origin, with the browser's real WebAuthn. Only drivers with a
 * virtual authenticator offer it; the approver tests skip without it.
 */
export interface WebAuthnLab {
  /** Opens a URL; returns its status, headers and HTML. */
  open(
    account: AccountCredentials,
    url: string,
  ): Promise<{ status: number; headers: Record<string, string>; html: string }>;
  /** The CSRF token the approval page sends (its X-CSRF-Token header), read from its own first POST. */
  csrf(account: AccountCredentials, continueUrl: string): Promise<string>;
  /** Posts JSON from the account's page, with its cookies. */
  post(
    account: AccountCredentials,
    path: string,
    body: unknown,
    headers?: Record<string, string>,
  ): Promise<LabReply>;
  /** An assertion for these options: without user verification, or with one named passkey, if asked. */
  assert(
    account: AccountCredentials,
    options: unknown,
    o?: { userVerified?: boolean; credentialId?: string },
  ): Promise<unknown>;
  /** A new passkey registration for these options (excluding none). */
  register(account: AccountCredentials, options: unknown): Promise<unknown>;
}

export class DriverError extends Error {}

export const approverDefaults = (c: HgkConfig) => ({
  registerOptions: c.approver.register_options ?? "/webauthn/register/options",
  registerVerify: c.approver.register_verify ?? "/webauthn/register/verify",
  approveButton: c.approver.approve_button ?? "#approve",
  declineButton: c.approver.decline_button ?? "#decline",
  manualTimeoutMs: (c.approver.manual_timeout_seconds ?? 300) * 1000,
  endpoint: (which: "options" | "approve" | "decline", ticketId: string) =>
    (
      c.approver.endpoints?.[which] ??
      {
        options: "/approve/{ticket_id}/webauthn/options",
        approve: "/approve/{ticket_id}/approve",
        decline: "/approve/{ticket_id}/decline",
      }[which]
    ).replace("{ticket_id}", encodeURIComponent(ticketId)),
});

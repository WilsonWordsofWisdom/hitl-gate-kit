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
}

export class DriverError extends Error {}

export const approverDefaults = (c: HgkConfig) => ({
  registerOptions: c.approver.register_options ?? "/webauthn/register/options",
  registerVerify: c.approver.register_verify ?? "/webauthn/register/verify",
  approveButton: c.approver.approve_button ?? "#approve",
  declineButton: c.approver.decline_button ?? "#decline",
  manualTimeoutMs: (c.approver.manual_timeout_seconds ?? 300) * 1000,
});

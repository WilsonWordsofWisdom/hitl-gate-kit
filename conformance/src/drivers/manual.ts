// The manual driver: a person enrols and approves. The suite prints what to do and
// waits; the runner sees the outcome through the ticket's state.
import { createInterface } from "node:readline/promises";
import type { HgkConfig } from "../config/load.ts";
import { approverDefaults, type AccountCredentials, type Driver } from "./driver.ts";

export class ManualDriver implements Driver {
  private readonly timeoutMs: number;

  constructor(config: HgkConfig) {
    this.timeoutMs = approverDefaults(config).manualTimeoutMs;
  }

  async enrol(account: AccountCredentials, enrolmentCode: string): Promise<void> {
    console.log(
      `\nEnrol a passkey for the ${account.name} test account (${account.username}) using enrolment code ` +
        `${enrolmentCode}, then press Enter.`,
    );
    if (!process.stdin.isTTY) return; // non-interactive: the account is expected to be enrolled already
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      await Promise.race([rl.question(""), new Promise((r) => setTimeout(r, this.timeoutMs))]);
    } finally {
      rl.close();
    }
  }

  approve(
    account: AccountCredentials,
    continueUrl: string,
    choice: "approve" | "decline" = "approve",
  ) {
    console.log(
      `\n${choice === "approve" ? "Approve" : "Decline"} as ${account.username}: ${continueUrl}`,
    );
    return Promise.resolve();
  }

  close() {
    return Promise.resolve();
  }
}

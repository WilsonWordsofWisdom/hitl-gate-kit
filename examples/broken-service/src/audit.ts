// Audit records (HGK-Audit): chained (AUD-4), with network addresses as a keyed
// HMAC naming its key (AUD-3), never secrets (AUD-2). A write can be made to fail
// through the test-mode inject hook, to check AUD-5.
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Faults } from "./faults.ts";
import { canonicalJson, sha256 } from "./json.ts";

export interface AuditRecord {
  seq: number;
  ts: string;
  event: string;
  outcome: "executed" | "blocked" | "error";
  route?: string;
  action?: string;
  resource?: { type: string; id: string };
  user_id?: string | null;
  requester?: string | null;
  actor_class?: string | null;
  actor_rule?: string | null;
  evidence?: Record<string, unknown> | null;
  decision?: "allow" | "gate" | "deny" | null;
  observe?: boolean;
  policy_version?: number | null;
  ticket_id?: string | null;
  reason?: string | null;
  ip_hmac?: string;
  ip_key_id?: string;
  prev_hash: string;
}

export class AuditWriteFailed extends Error {}

export type AuditInput = Omit<AuditRecord, "seq" | "ts" | "prev_hash" | "ip_hmac" | "ip_key_id"> & {
  ip?: string;
};

export class AuditLog {
  readonly records: AuditRecord[] = [];
  failWrites = false;
  private readonly key = randomBytes(32);
  private readonly keyId = `ipkey-${randomBytes(4).toString("hex")}`;
  private readonly faults: Faults;
  private readonly now: () => number;

  constructor(faults: Faults, now: () => number) {
    this.faults = faults;
    this.now = now;
  }

  write(input: AuditInput): AuditRecord {
    if (this.failWrites) throw new AuditWriteFailed("audit write failed (injected)");
    const { ip, ...rest } = input;
    const prev = this.records.at(-1);
    const record: AuditRecord = {
      seq: this.records.length + 1,
      ts: new Date(this.now()).toISOString(),
      ...rest,
      prev_hash: this.faults.has("break_audit_chain")
        ? randomBytes(32).toString("base64url")
        : prev
          ? sha256(canonicalJson(prev))
          : "",
    };
    if (ip !== undefined) {
      if (this.faults.has("plain_ip_hash")) {
        record.ip_hmac = createHash("sha256").update(ip).digest("base64url");
        record.ip_key_id = "none";
      } else {
        record.ip_hmac = createHmac("sha256", this.key).update(ip).digest("base64url");
        record.ip_key_id = this.keyId;
      }
    }
    this.records.push(record);
    return record;
  }
}

/** True if every record's prev_hash is the hash of the record before it. */
export function chainHolds(records: AuditRecord[]): boolean {
  return records.every((r, i) => i === 0 || r.prev_hash === sha256(canonicalJson(records[i - 1])));
}

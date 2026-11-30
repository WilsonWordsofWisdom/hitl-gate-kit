// The policy (HGK-Policy): loaded once at start-up, checked, then read-only.
// An invalid policy stops start-up (POL-1).
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "yaml";
import type { Faults } from "./faults.ts";

export type Decision = "allow" | "gate" | "deny";
export type ActorClass = "human" | "declared_agent" | "suspected_agent" | "unknown";

export interface Policy {
  version: number;
  read_only: string[];
  actions: Record<string, Record<ActorClass, Decision>>;
  critical: string[];
  gate: {
    ttl_seconds: number;
    profiles: string[];
    max_failed_attempts?: number;
    max_pending?: number;
    [setting: string]: unknown;
  };
}

const SCHEMAS = new URL("../../../schemas/", import.meta.url);
const readSchema = (name: string) =>
  JSON.parse(readFileSync(new URL(name, SCHEMAS), "utf8")) as object;

const ajv = new Ajv2020({ allErrors: true, strict: true });
ajv.addSchema(readSchema("common.schema.json"), "common.schema.json");
const validate = ajv.compile<Policy>(readSchema("policy.schema.json"));

const RESERVED = ["approver_credential_add", "approver_credential_remove", "recovery_change"];

/** Checks a policy as the gate must at start-up; throws listing every problem. */
export function checkPolicy(data: unknown): Policy {
  if (!validate(data)) {
    const problems = (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`);
    throw new Error(`Invalid policy:\n  ${[...new Set(problems)].join("\n  ")}`);
  }
  const both = data.read_only.filter((a) => a in data.actions);
  if (both.length > 0) throw new Error(`Invalid policy: read-only and gated: ${both.join(", ")}`);
  const stray = data.critical.filter((a) => !(a in data.actions));
  if (stray.length > 0)
    throw new Error(`Invalid policy: critical without a row: ${stray.join(", ")}`);
  return data;
}

/** Loads the policy file. The policy faults load a broken policy and skip the check. */
export function loadPolicy(file: URL | string, faults: Faults): Policy {
  const data = parse(readFileSync(file, "utf8"), { uniqueKeys: true }) as Policy;
  if (faults.has("accept_loose_policy")) {
    const pay = data.actions.pay_invoice;
    if (pay) pay.human = "allow"; // looser for human than for unknown
    return data;
  }
  if (faults.has("credential_actions_not_critical")) {
    data.critical = data.critical.filter((a) => !RESERVED.includes(a));
    return data;
  }
  return checkPolicy(data);
}

export function decide(
  policy: Policy,
  action: string,
  actor: ActorClass,
  faults: Faults,
): Decision {
  if (policy.read_only.includes(action)) return "allow";
  const row = policy.actions[action];
  if (row) return row[actor];
  return faults.has("allow_unlisted") ? "allow" : "deny";
}

export const isCritical = (policy: Policy, action: string) => policy.critical.includes(action);

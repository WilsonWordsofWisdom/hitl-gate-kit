// The test catalogue (implementation plan K3 step 3). Each test names the requirement
// IDs it checks; spec/index.md lists the same tests (checked by test/catalogue.test.ts).
// K3-d1: the gate, tickets, responses, policy and ACT-1. K3-d2: the approver. K3-d3:
// Level 2 (limits, observe mode, actor evidence, audit, APR-6 and APR-7).
import { ACTOR_TESTS } from "./actor.ts";
import { APPROVER_TESTS } from "./approver.ts";
import { AUDIT_TESTS } from "./audit.ts";
import { GATE_TESTS } from "./gate.ts";
import { LIMIT_TESTS } from "./limits.ts";
import { MODE_TESTS } from "./modes.ts";
import { POLICY_TESTS } from "./policy.ts";
import { RESPONSE_TESTS } from "./responses.ts";
import { TICKET_TESTS } from "./tickets.ts";
import type { TestCase } from "./types.ts";

export const CATALOGUE: TestCase[] = [
  ...GATE_TESTS,
  ...TICKET_TESTS,
  ...RESPONSE_TESTS,
  ...POLICY_TESTS,
  ...APPROVER_TESTS,
  ...LIMIT_TESTS,
  ...MODE_TESTS,
  ...ACTOR_TESTS,
  ...AUDIT_TESTS,
];

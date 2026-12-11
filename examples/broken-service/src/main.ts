// Starts broken-service from environment variables. See README.md.
import { readFileSync } from "node:fs";
import { FAULTS, parseFaults } from "./faults.ts";
import { loadPolicy } from "./policy.ts";
import { createService } from "./service.ts";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Set ${name}`);
  return v;
}

const env = process.env;
const port = Number(env.PORT ?? 8080);
const environment = (env.HGK_ENVIRONMENT ?? "test") as "test" | "staging" | "production";
const faults = parseFaults(env.HGK_FAULTS);
const policy = loadPolicy(new URL("../policy.yaml", import.meta.url), faults);
// Observe mode (CORE-16) needs two settings: HGK_OBSERVE=1 and an end time.
const observe =
  env.HGK_OBSERVE === "1"
    ? { until: env.HGK_OBSERVE_UNTIL ? Date.parse(env.HGK_OBSERVE_UNTIL) : null }
    : undefined;
if (observe && observe.until !== null && Number.isNaN(observe.until)) {
  throw new Error("HGK_OBSERVE_UNTIL must be a date and time, for example 2026-11-30T18:00:00Z");
}

const { server } = createService({
  origin: env.HGK_ORIGIN ?? `http://localhost:${port}`,
  environment,
  testMode: env.HGK_TEST_MODE === "1",
  ...(env.HGK_TEST_KEY ? { testKey: env.HGK_TEST_KEY } : {}),
  faults,
  policy,
  ...(observe ? { observe } : {}),
  // APR-8: an attestation key trusted in test mode only, such as the suite's
  // conformance/fixtures/test-attestation-key.pem.
  ...(env.HGK_TEST_ATTESTATION_KEY_FILE
    ? { testAttestationKeys: [readFileSync(env.HGK_TEST_ATTESTATION_KEY_FILE, "utf8")] }
    : {}),
  users: [
    { username: required("HGK_PRIMARY_USERNAME"), password: required("HGK_PRIMARY_PASSWORD") },
    { username: required("HGK_SECONDARY_USERNAME"), password: required("HGK_SECONDARY_PASSWORD") },
  ],
  ...(env.HGK_TICKET_TTL_SECONDS ? { ticketTtlSeconds: Number(env.HGK_TICKET_TTL_SECONDS) } : {}),
  ...(env.HGK_GATE_STATUS ? { gateStatus: Number(env.HGK_GATE_STATUS) as 403 | 401 | 202 } : {}),
  ...(env.HGK_RATE_TICKETS_PER_MINUTE
    ? { ticketsPerMinute: Number(env.HGK_RATE_TICKETS_PER_MINUTE) }
    : {}),
  ...(env.HGK_RATE_APPROVALS_PER_MINUTE
    ? { approvalsPerMinute: Number(env.HGK_RATE_APPROVALS_PER_MINUTE) }
    : {}),
});

if (faults.size > 0) {
  console.error("*** broken-service: FAULTS ON, this service is deliberately insecure ***");
  for (const f of faults) console.error(`  ${f}: ${FAULTS[f]}`);
}
server.listen(port, "127.0.0.1", () => {
  console.error(
    `broken-service on http://localhost:${port} (${environment}${env.HGK_TEST_MODE === "1" ? ", test mode" : ""})`,
  );
});

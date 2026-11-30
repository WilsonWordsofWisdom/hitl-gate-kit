// Production guard (implementation plan K3 step 4). The suite creates tickets,
// enrols passkeys and floods rate limits, so it must not run against production
// by accident. Only the person running it can override, with a command-line flag:
// a config file copied from elsewhere can't authorise itself.
import type { HgkConfig } from "./load.ts";

export class ProductionRefused extends Error {}

export function checkProductionGuard(config: HgkConfig, allowProduction: boolean): void {
  if (config.target.environment === "production" && !allowProduction) {
    throw new ProductionRefused(
      `Refusing to run against ${config.target.base_url}: the config marks it as production. ` +
        "The suite creates tickets, enrols passkeys and triggers rate limits. " +
        "Run it against a test environment, or pass --allow-production if you really mean to.",
    );
  }
}

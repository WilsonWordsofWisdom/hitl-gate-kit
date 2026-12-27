// Loads and checks hgk.config.yaml (implementation plan K3 step 1). Every problem is
// reported with where it is, so an invalid config fails with a clear message.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { YAMLParseError, parse } from "yaml";

const addFormats = addFormatsModule as unknown as typeof addFormatsModule.default;

const SCHEMAS = new URL("../../../schemas/", import.meta.url);

export interface Account {
  username_env: string;
  password_env: string;
}

export interface RequestSpec {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: Record<string, unknown>;
}

export interface GatedAction {
  name: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  resource_id?: string;
  body?: Record<string, unknown>;
  critical?: boolean;
  alternate_paths?: RequestSpec[];
  profiles?: ("webauthn" | "oidc" | "ciba")[];
  state_change?: RequestSpec;
}

export interface HgkConfig {
  version: 1;
  target: { base_url: string; environment: "test" | "staging" | "production" };
  sign_in: { path: string; username_field: string; password_field: string };
  accounts: { primary: Account; secondary: Account };
  approver: {
    driver: "webauthn-virtual" | "manual";
    register_options?: string;
    register_verify?: string;
    approve_button?: string;
    decline_button?: string;
    manual_timeout_seconds?: number;
    endpoints?: { options?: string; approve?: string; decline?: string };
    credential_add?: RequestSpec;
  };
  gate: {
    status?: 403 | 401 | 202;
    observe_mode?: boolean;
    external_policy_engine?: boolean;
    audit_store?: "chained" | "append_only";
    rate_limits?: { ticket_creation_per_minute?: number; approval_attempts_per_minute?: number };
  };
  hooks: {
    test_key_env: string;
    enrolment_code: string;
    policy_export: string;
    audit_export: string;
    notification_log: string;
    inject?: string;
    reset?: string;
    ticket_lifetime_seconds?: number;
  };
  unlisted_action?: RequestSpec;
  tokens?: {
    valid_env?: string;
    foreign_env?: string;
    delegated_env?: string;
    other_actor_env?: string;
  };
  actor?: {
    declare_headers?: Record<string, string>;
    suspicious_headers?: Record<string, string>;
  };
  csrf?: { header?: string; page: string; meta?: string };
  mcp?: {
    path: string;
    ticket_argument?: string;
    status_tool?: string;
    tools: Record<string, { name: string; arguments?: Record<string, unknown> }>;
  };
  observe?: { notices?: string; toggle_probes?: RequestSpec[] };
  gated_actions: GatedAction[];
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(file: string, problems: string[]) {
    super(`${file} is not a valid HGK config:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.problems = problems;
  }
}

function readSchema(name: string): object {
  return JSON.parse(readFileSync(new URL(name, SCHEMAS), "utf8")) as object;
}

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
ajv.addSchema(readSchema("common.schema.json"), "common.schema.json");
const validate = ajv.compile<HgkConfig>(readSchema("hgk-config.schema.json"));

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// "/accounts/primary/password" -> "accounts.primary.password"
const where = (pointer: string) => pointer.slice(1).replaceAll("/", ".") || "(top level)";

/** Parses and checks a config's text; throws ConfigError listing every problem. */
export function parseConfig(text: string, file = "hgk.config.yaml"): HgkConfig {
  let data: unknown;
  try {
    data = parse(text, { uniqueKeys: true });
  } catch (err) {
    if (err instanceof YAMLParseError) {
      const at = err.linePos?.[0];
      throw new ConfigError(file, [
        `${at ? `line ${at.line}, column ${at.col}: ` : ""}${err.message.split("\n")[0]}`,
      ]);
    }
    throw err;
  }

  if (!validate(data)) {
    const problems = (validate.errors ?? []).map((e) => {
      const path = where(e.instancePath);
      if (e.keyword === "additionalProperties") {
        const extra = (e.params as { additionalProperty: string }).additionalProperty;
        const hint = /password|secret|token/i.test(extra)
          ? " (credentials never go in the config: name an environment variable with *_env)"
          : "";
        return `${path}: unknown field "${extra}"${hint}`;
      }
      if (e.keyword === "pattern" && e.instancePath === "/target/base_url") {
        return `${path}: must be an origin only (scheme, host, optional port), with no path and no user name or password`;
      }
      if (e.keyword === "enum") {
        const allowed = (e.params as { allowedValues: unknown[] }).allowedValues;
        return `${path}: must be one of ${allowed.map((v) => JSON.stringify(v)).join(", ")}`;
      }
      return `${path}: ${e.message ?? "is invalid"}`;
    });
    throw new ConfigError(file, [...new Set(problems)]);
  }

  const names = new Set(data.gated_actions.map((a) => a.name));
  const unknown = Object.keys(data.mcp?.tools ?? {}).filter((n) => !names.has(n));
  if (unknown.length > 0) {
    throw new ConfigError(
      file,
      unknown.map((n) => `mcp.tools.${n}: no gated action has this name`),
    );
  }

  const url = new URL(data.target.base_url);
  // Also enforced by the schema; checked again because this value is printed.
  if (url.username || url.password) {
    throw new ConfigError(file, ["target.base_url: must not contain a user name or password"]);
  }
  if (
    url.protocol === "http:" &&
    !LOCAL_HOSTS.has(url.hostname) &&
    !url.hostname.endsWith(".localhost")
  ) {
    throw new ConfigError(file, [
      "target.base_url: must use https, except for localhost (passkeys need a secure origin)",
    ]);
  }
  return data;
}

/** Reads and checks a config file. */
export function loadConfig(file: string): HgkConfig {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    throw new ConfigError(file, [`can't be read: ${(err as Error).message}`]);
  }
  return parseConfig(text, file);
}

/**
 * The config fields whose environment variable isn't set, for example
 * "accounts.secondary.password_env". Field names, not variable names or values, so
 * nothing read from a credential field is ever printed.
 */
export function missingEnv(config: HgkConfig, env: NodeJS.ProcessEnv = process.env): string[] {
  const fields: [string, string][] = [
    ["accounts.primary.username_env", config.accounts.primary.username_env],
    ["accounts.primary.password_env", config.accounts.primary.password_env],
    ["accounts.secondary.username_env", config.accounts.secondary.username_env],
    ["accounts.secondary.password_env", config.accounts.secondary.password_env],
    ["hooks.test_key_env", config.hooks.test_key_env],
  ];
  return fields.filter(([, variable]) => !env[variable]).map(([field]) => field);
}

// The kit's JSON Schemas, for checking what the target returns.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";

const addFormats = addFormatsModule as unknown as typeof addFormatsModule.default;
const SCHEMAS = new URL("../../../schemas/", import.meta.url);
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
for (const name of [
  "common",
  "gated-response",
  "denied",
  "rate-limited",
  "ticket-invalid",
  "ticket-status",
  "policy",
  "audit-record",
]) {
  ajv.addSchema(
    JSON.parse(readFileSync(new URL(`${name}.schema.json`, SCHEMAS), "utf8")) as object,
    `${name}.schema.json`,
  );
}

/** Problems found validating a value against one of the kit's schemas; empty if valid. */
export function schemaProblems(schema: string, value: unknown): string[] {
  const validate = ajv.getSchema(`${schema}.schema.json`);
  if (!validate) throw new Error(`no schema ${schema}`);
  return validate(value)
    ? []
    : (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? ""}`);
}

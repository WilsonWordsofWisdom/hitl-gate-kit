// The JSON Canonicalization Scheme (RFC 8785) over parsed JSON, for checking the
// audit chain (HGK-Audit AUD-4). JavaScript's number serialisation and its default
// string sort (by UTF-16 code units) are the ones RFC 8785 specifies.
import { createHash } from "node:crypto";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const o = value as Record<string, unknown>;
  const members = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`);
  return `{${members.join(",")}}`;
}

/** base64url(SHA-256(JCS(value))), as in HGK-Core section 6. */
export const jcsHash = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value), "utf8").digest("base64url");

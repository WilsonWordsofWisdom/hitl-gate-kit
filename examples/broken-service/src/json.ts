// JSON for hashing (HGK-Core section 6): parsing that refuses duplicate member
// names (I-JSON, RFC 7493), the RFC 8785 canonical form, and SHA-256.
import { createHash } from "node:crypto";

export class InvalidJson extends Error {}

/** Throws InvalidJson if any object in the JSON text repeats a member name. */
export function assertNoDuplicateKeys(text: string): void {
  // Each open container: a Set of member names for objects, null for arrays.
  const stack: (Set<string> | null)[] = [];
  let expectKey = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      const top = stack.at(-1);
      if (expectKey && top) {
        const key = JSON.parse(text.slice(i, j + 1)) as string;
        if (top.has(key)) throw new InvalidJson(`duplicate member name "${key}"`);
        top.add(key);
      }
      expectKey = false;
      i = j;
    } else if (c === "{") {
      stack.push(new Set());
      expectKey = true;
    } else if (c === "[") {
      stack.push(null);
    } else if (c === "}" || c === "]") {
      stack.pop();
    } else if (c === ",") {
      expectKey = stack.at(-1) instanceof Set;
    }
  }
}

/** Parses a JSON request body; refuses invalid JSON and duplicate member names. */
export function parseJsonBody(text: string, allowDuplicates = false): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InvalidJson("not valid JSON");
  }
  if (!allowDuplicates) assertNoDuplicateKeys(text);
  return value;
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function checkString(s: string) {
  if (LONE_SURROGATE.test(s)) throw new InvalidJson("lone surrogate");
}

/** RFC 8785 canonical form. Refuses non-finite numbers and lone surrogates. */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new InvalidJson("non-finite number");
      return JSON.stringify(value);
    case "string":
      checkString(value);
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
      const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries
        .map(([k, v]) => {
          checkString(k);
          return `${JSON.stringify(k)}:${canonicalJson(v)}`;
        })
        .join(",")}}`;
    }
    default:
      throw new InvalidJson(`can't canonicalise a ${typeof value}`);
  }
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

// The runner's requirement table matches the requirement index.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REQUIREMENTS } from "../src/requirements.ts";

const index = readFileSync(new URL("../../spec/index.md", import.meta.url), "utf8");

describe("requirement table", () => {
  it("has every ID in spec/index.md, at the same level", () => {
    const rows = [
      ...index.matchAll(/^\| \[([A-Z]+-\d+)\]\([^)]*\) \|[^|]*\|[^|]*\| ([^|]+) \|/gm),
    ].map((m) => [m[1] ?? "", (m[2] ?? "").trim()] as const);
    expect(rows.length).toBeGreaterThan(40);
    const fromIndex = Object.fromEntries(
      rows.map(([id, level]) => [id, /^\d/.test(level ?? "") ? Number(level?.[0]) : null]),
    );
    expect(REQUIREMENTS).toEqual(fromIndex);
  });
});

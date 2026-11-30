// The catalogue and the requirement index agree: every test the catalogue runs is
// listed in spec/index.md against exactly the requirements it claims to check.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CATALOGUE } from "../src/catalogue/index.ts";

const index = readFileSync(new URL("../../spec/index.md", import.meta.url), "utf8");

/** Test ID → the requirement IDs whose index row lists it. */
function testsInIndex(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of index.split("\n")) {
    const id = /^\| \[([A-Z]+-\d+)\]/.exec(line)?.[1];
    if (!id) continue;
    const testsCell = line.split(" | ")[5] ?? "";
    for (const [, test] of testsCell.matchAll(/`([a-z0-9.-]+)`/g)) {
      if (test) map.set(test, [...(map.get(test) ?? []), id]);
    }
  }
  return map;
}

describe("catalogue", () => {
  it("has unique test IDs", () => {
    const ids = CATALOGUE.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("matches the requirement index", () => {
    const listed = testsInIndex();
    for (const t of CATALOGUE) {
      expect({ test: t.id, requirements: listed.get(t.id) ?? [] }).toEqual({
        test: t.id,
        requirements: t.requirements,
      });
    }
  });
});

// Every requirement ID and the conformance level it belongs to, as in the
// requirement index (spec/index.md). test/requirements.test.ts keeps them in step.

export type Level = 1 | 2 | 3;

/** null: optional (MAY), so it never blocks a level. */
export const REQUIREMENTS: Record<string, Level | null> = {
  "CORE-1": 1,
  "CORE-2": 1,
  "CORE-3": 1,
  "CORE-4": 1,
  "CORE-5": 1,
  "CORE-6": 1,
  "CORE-7": 1,
  "CORE-8": 1,
  "CORE-9": 1,
  "CORE-10": 1,
  "CORE-11": 1,
  "CORE-12": 1,
  "CORE-13": 1,
  "CORE-14": 1,
  "CORE-15": 2,
  "CORE-16": 2,
  "CORE-17": 1,
  "CORE-18": 2,
  "CORE-19": 2,
  "POL-1": 1,
  "POL-2": 1,
  "APR-1": 1,
  "APR-2": 1,
  "APR-3": 1,
  "APR-4": 1,
  "APR-5": 1,
  "APR-6": 2,
  "APR-7": 2,
  "APR-8": null,
  "APR-9": 1,
  "APR-10": 1,
  "APR-11": 1,
  "APR-12": 1,
  "ACT-1": 1,
  "ACT-2": 2,
  "ACT-3": 2,
  "ACT-4": 2,
  "AUD-1": 2,
  "AUD-2": 2,
  "AUD-3": 2,
  "AUD-4": 2,
  "AUD-5": 2,
  "AUD-6": 2,
};

/** The requirements a level needs: its own and every lower level's. */
export const requiredFor = (level: Level) =>
  Object.entries(REQUIREMENTS)
    .filter(([, l]) => l !== null && l <= level)
    .map(([id]) => id);

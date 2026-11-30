// A conformance test: an ID, the requirement IDs it checks, and what it does.
import type { Context } from "../runner/context.ts";

export interface TestCase {
  id: string;
  title: string;
  requirements: string[];
  run(ctx: Context): Promise<void>;
}

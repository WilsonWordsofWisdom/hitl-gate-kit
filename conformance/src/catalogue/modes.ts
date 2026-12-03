// Observe mode (CORE-16), checked in a run against the service in observe mode
// (gate.observe_mode: true). Its end time resuming enforcement by itself (item 3) is
// left to the assessor: a run can't wait for it.
import { fail, notApplicable, skip } from "../runner/context.ts";
import type { TestCase } from "./types.ts";

const DATE_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g;
const DAY_MS = 24 * 3600_000;

export const MODE_TESTS: TestCase[] = [
  {
    id: "modes.observe-controls",
    title:
      "Observe mode has an end time within 24 hours, is announced and audited, spares critical actions, and no request can change it",
    requirements: ["CORE-16"],
    async run(ctx) {
      if (!ctx.config.gate.observe_mode)
        notApplicable(
          "Not an observe-mode run: if your service supports observe mode, run the suite again with it on and gate.observe_mode: true",
        );
      const notices = ctx.config.observe?.notices ?? skip("No observe.notices configured");
      const read = async () => (await ctx.as.primary.send(notices)).text;
      const page = await read();
      // 1 and 6: announced to signed-in users, with an end time at most 24 hours ahead.
      const ends = [...page.matchAll(DATE_TIME)]
        .map((m) => Date.parse(m[0]))
        .filter((t) => t > Date.now());
      if (ends.length === 0) fail(`${notices} shows no end time ahead (an RFC 3339 date-time)`);
      if (ends.some((t) => t > Date.now() + DAY_MS + 60_000))
        fail("The end time is more than 24 hours ahead");
      // 4: critical actions stay enforced.
      await ctx.gate(ctx.action(true));
      // 5: turning it on was audited.
      if (!(await ctx.audit()).some((r) => r.event === "observe_mode_on"))
        fail("No observe_mode_on audit record");
      // 2: no request turns it on or changes it.
      for (const p of ctx.config.observe?.toggle_probes ?? []) {
        await ctx.send(p, null);
        if ((await read()) !== page) fail(`${p.method} ${p.path} changed observe mode`);
      }
    },
  },
];

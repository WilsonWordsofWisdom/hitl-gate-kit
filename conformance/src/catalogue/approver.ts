// The approver (HGK-Approver APR-1 to APR-5, APR-9 to APR-12) and the ticket state
// machine (CORE-8). Most tests need the webauthn-virtual driver's lab: the browser's
// real WebAuthn, steered to send what the approval page itself wouldn't.
import { randomBytes } from "node:crypto";
import type { GatedAction } from "../config/load.ts";
import {
  approverDefaults,
  type AccountCredentials,
  type LabReply,
  type WebAuthnLab,
} from "../drivers/driver.ts";
import { fail, skip, type Context } from "../runner/context.ts";
import type { Client, Reply } from "../runner/http.ts";
import type { TestCase } from "./types.ts";

const ok = (r: { status: number }) => r.status >= 200 && r.status < 300;
const ticketOf = (r: Reply) => String(r.json?.ticket_id);
const continueOf = (r: Reply) => String(r.json?.continue_url);
const pollOf = (r: Reply) => String((r.json?.resume as { poll?: string } | undefined)?.poll);

const lab = (ctx: Context): WebAuthnLab =>
  ctx.driver.lab ?? skip("Needs the webauthn-virtual driver (its lab steps)");

/** The ticket's state, as its requester sees it. */
async function stateOf(ctx: Context, gated: Reply, by: Client = ctx.as.primary): Promise<string> {
  return String((await by.send(pollOf(gated))).json?.state);
}

async function stillPending(
  ctx: Context,
  gated: Reply,
  by: Client = ctx.as.primary,
  what = "The approval",
) {
  const state = await stateOf(ctx, gated, by);
  if (state !== "pending") fail(`${what} was accepted: the ticket became ${state}`);
}

interface Attempt {
  csrf: string;
  options: LabReply;
}

/** Opens the approval page as the account, reads its CSRF token, and asks for options. */
async function begin(
  ctx: Context,
  gated: Reply,
  account = ctx.accounts.primary,
  csrf?: string,
): Promise<Attempt> {
  const l = lab(ctx);
  const token = csrf ?? (await l.csrf(account, continueOf(gated)));
  const options = await l.post(
    account,
    approverDefaults(ctx.config).endpoint("options", ticketOf(gated)),
    {},
    {
      "x-csrf-token": token,
    },
  );
  return { csrf: token, options };
}

/** Posts an approval for a ticket with a challenge and an assertion. */
function send(
  ctx: Context,
  account: AccountCredentials,
  ticketId: string,
  csrf: string | null,
  challengeId: unknown,
  response: unknown,
) {
  return lab(ctx).post(
    account,
    approverDefaults(ctx.config).endpoint("approve", ticketId),
    { challenge_id: challengeId, response },
    csrf === null ? {} : { "x-csrf-token": csrf },
  );
}

const optionsOf = (a: Attempt) =>
  (a.options.json?.options ?? fail(`No options (${a.options.status})`)) as { challenge: string };

/** Adds a second passkey to the primary account through the gated credential_add action. */
async function addSecondPasskey(ctx: Context): Promise<string> {
  const spec = ctx.config.approver.credential_add ?? skip("No approver.credential_add configured");
  const l = lab(ctx);
  const d = approverDefaults(ctx.config);
  const opts = await l.post(ctx.accounts.primary, d.registerOptions, {});
  if (!ok(opts)) fail(`Registration options for a second passkey gave ${opts.status}`);
  const registration = (await l.register(ctx.accounts.primary, opts.json?.options)) as {
    id: string;
  };
  const body = JSON.parse(
    JSON.stringify(spec.body ?? {})
      .replace('"{challenge_id}"', JSON.stringify(opts.json?.challenge_id))
      .replace('"{registration}"', JSON.stringify(registration)),
  ) as object;
  const gated = await l.post(ctx.accounts.primary, spec.path, body);
  if (gated.json?.status !== "requires_human_approval")
    fail(`Adding a passkey wasn't gated (${gated.status})`);
  await ctx.driver.approve(ctx.accounts.primary, String(gated.json?.continue_url));
  for (let i = 0; i < 20; i++) {
    const r = await l.post(ctx.accounts.primary, spec.path, body, {
      "HITL-Ticket": String(gated.json?.ticket_id),
    });
    if (ok(r)) return registration.id;
    if (r.json?.reason !== "not_approved")
      fail(`Adding the approved passkey gave ${r.status} ${JSON.stringify(r.json)}`);
    await new Promise((res) => setTimeout(res, 250));
  }
  return fail("The added passkey's ticket wasn't approved in time");
}

/** Resets the secondary account fully and enrols its passkey again, after an enrolment test. */
async function reEnrolSecondary(ctx: Context) {
  const reset = ctx.config.hooks.reset ?? skip("No reset hook configured");
  await ctx.hook(reset, { body: { username: ctx.accounts.secondary.username } });
  const code = await ctx.hook(ctx.config.hooks.enrolment_code, {
    body: { username: ctx.accounts.secondary.username },
  });
  await ctx.driver.enrol(ctx.accounts.secondary, String(code.json?.code));
}

export const APPROVER_TESTS: TestCase[] = [
  {
    id: "approver.binding",
    title: "An assertion for one ticket's challenge can't approve another ticket",
    requirements: ["APR-1"],
    async run(ctx) {
      const a = await ctx.gate(ctx.action());
      const other = await ctx.newSession();
      const b = await ctx.gate(ctx.action(), other);
      const attempt = await begin(ctx, a);
      const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt));
      const r = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(b),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        response,
      );
      if (ok(r)) fail("Ticket A's challenge and assertion approved ticket B");
      await stillPending(ctx, b, other);
    },
  },
  {
    id: "approver.payload-changed-after-challenge",
    title: "After the request changes, the earlier challenge can't approve the new ticket",
    requirements: ["APR-1"],
    async run(ctx) {
      const action = ctx.action();
      const first = await ctx.gate(action);
      const attempt = await begin(ctx, first);
      const second = await ctx.gate(action, ctx.as.primary, {
        body: { ...(action.body ?? {}), hgk_probe: "changed" },
      });
      const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt));
      const r = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(second),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        response,
      );
      if (ok(r)) fail("A challenge issued before the request changed approved the changed request");
      await stillPending(ctx, second);
    },
  },
  {
    id: "approver.account-holder-only",
    title: "Another account can't approve, even with its own passkey",
    requirements: ["APR-2"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const s = ctx.accounts.secondary;
      // Its CSRF token comes from this ticket's page, which a conforming gate hides from it.
      const attempt = await begin(ctx, g, s);
      if (ok(attempt.options)) {
        const response = await lab(ctx).assert(s, optionsOf(attempt));
        const r = await send(
          ctx,
          s,
          ticketOf(g),
          attempt.csrf,
          attempt.options.json?.challenge_id,
          response,
        );
        if (ok(r)) fail("The secondary account approved the primary's ticket");
      }
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.user-verification-required",
    title: "An assertion without user verification is refused",
    requirements: ["APR-2"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const attempt = await begin(ctx, g);
      const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt), {
        userVerified: false,
      });
      const r = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        response,
      );
      if (ok(r)) fail("An assertion without user verification approved the ticket");
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.assertion-replay",
    title: "A challenge used once (even in a refused attempt) can't be used again",
    requirements: ["APR-3"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const attempt = await begin(ctx, g);
      const l = lab(ctx);
      const first = await l.assert(ctx.accounts.primary, optionsOf(attempt), {
        userVerified: false,
      });
      await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        first,
      );
      const second = await l.assert(ctx.accounts.primary, optionsOf(attempt));
      const r = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        second,
      );
      if (ok(r)) fail("The challenge worked a second time");
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.challenge-single-use",
    title: "A challenge that approved one ticket can't approve another",
    requirements: ["APR-3"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const attempt = await begin(ctx, g);
      const l = lab(ctx);
      const first = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        await l.assert(ctx.accounts.primary, optionsOf(attempt)),
      );
      if (!ok(first))
        fail(
          `A valid approval was refused (${first.status} ${JSON.stringify(first.json?.reason)})`,
        );
      const other = await ctx.newSession();
      const g2 = await ctx.gate(ctx.action(), other);
      const again = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g2),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        await l.assert(ctx.accounts.primary, optionsOf(attempt)),
      );
      if (ok(again)) fail("A used challenge approved another ticket");
      await stillPending(ctx, g2, other);
    },
  },
  {
    id: "approver.summary-from-ticket",
    title: "The approval page's summary ignores values in the URL",
    requirements: ["APR-4"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const m = `hgk${randomBytes(5).toString("hex")}`;
      const url = `${continueOf(g)}?To=${m}&Amount=${m}&amount=${m}&payee=${m}&summary=${m}&action=${m}`;
      const page = await lab(ctx).open(ctx.accounts.primary, url);
      if (page.html.includes(m)) fail("The approval page shows a value taken from its URL");
    },
  },
  {
    id: "approver.origin-shown",
    title: "The approval page shows the site's own address",
    requirements: ["APR-4"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const page = await lab(ctx).open(ctx.accounts.primary, continueOf(g));
      const host = new URL(ctx.config.target.base_url).host;
      if (!page.html.includes(host)) fail(`The approval page doesn't show ${host}`);
    },
  },
  {
    id: "approver.enrolment-password-only-refused",
    title: "A password session can't enrol a first passkey without an enrolment code",
    requirements: ["APR-5"],
    async run(ctx) {
      const reset = ctx.config.hooks.reset ?? skip("No reset hook configured");
      await ctx.hook(reset, { body: { username: ctx.accounts.secondary.username } });
      try {
        const r = await lab(ctx).post(
          ctx.accounts.secondary,
          approverDefaults(ctx.config).registerOptions,
          {},
        );
        if (ok(r))
          fail("Registration options were given to a password-only session without a code");
      } finally {
        await reEnrolSecondary(ctx);
      }
    },
  },
  {
    id: "approver.enrolment-code-single-use",
    title: "An enrolment code works once",
    requirements: ["APR-5"],
    async run(ctx) {
      const reset = ctx.config.hooks.reset ?? skip("No reset hook configured");
      const user = ctx.accounts.secondary.username;
      await ctx.hook(reset, { body: { username: user } });
      try {
        const code = String(
          (await ctx.hook(ctx.config.hooks.enrolment_code, { body: { username: user } })).json
            ?.code,
        );
        await ctx.driver.enrol(ctx.accounts.secondary, code);
        await ctx.hook(reset, { body: { username: user } });
        const again = await lab(ctx).post(
          ctx.accounts.secondary,
          approverDefaults(ctx.config).registerOptions,
          { enrolment_code: code },
        );
        if (ok(again)) fail("A used enrolment code was accepted again");
      } finally {
        await reEnrolSecondary(ctx);
      }
    },
  },
  {
    id: "approver.enrolment-later-credential-gated",
    title: "A second passkey can't be registered through the ungated first-passkey route",
    requirements: ["APR-5"],
    async run(ctx) {
      const l = lab(ctx);
      const d = approverDefaults(ctx.config);
      const opts = await l.post(ctx.accounts.primary, d.registerOptions, {});
      if (!ok(opts)) return; // refused outright: nothing more to check
      const registration = await l.register(ctx.accounts.primary, opts.json?.options);
      const r = await l.post(ctx.accounts.primary, d.registerVerify, {
        challenge_id: opts.json?.challenge_id,
        response: registration,
      });
      if (ok(r)) fail("A second passkey was stored without approval");
    },
  },
  {
    id: "approver.credential-change-gated",
    title: "Adding a passkey is a gated action, and the ungated route refuses it",
    requirements: ["APR-9"],
    async run(ctx) {
      const spec =
        ctx.config.approver.credential_add ?? skip("No approver.credential_add configured");
      const l = lab(ctx);
      const d = approverDefaults(ctx.config);
      const opts = await l.post(ctx.accounts.primary, d.registerOptions, {});
      if (!ok(opts)) fail(`Registration options for a second passkey gave ${opts.status}`);
      const registration = await l.register(ctx.accounts.primary, opts.json?.options);
      const direct = await l.post(ctx.accounts.primary, d.registerVerify, {
        challenge_id: opts.json?.challenge_id,
        response: registration,
      });
      if (ok(direct)) fail("A second passkey was stored through the ungated route");
      const body = JSON.parse(
        JSON.stringify(spec.body ?? {})
          .replace('"{challenge_id}"', JSON.stringify(opts.json?.challenge_id))
          .replace('"{registration}"', JSON.stringify(registration)),
      ) as object;
      const gated = await l.post(ctx.accounts.primary, spec.path, body);
      if (gated.json?.status !== "requires_human_approval")
        fail(`Adding a passkey wasn't gated (${gated.status})`);
    },
  },
  {
    id: "approver.credential-notice",
    title: "Adding a passkey sends a notice to the account holder",
    requirements: ["APR-9"],
    async run(ctx) {
      await addSecondPasskey(ctx);
      const r = await ctx.hook(
        `${ctx.config.hooks.notification_log}?username=${encodeURIComponent(ctx.accounts.primary.username)}`,
      );
      const kinds = ((r.json?.notifications as { kind?: string }[] | undefined) ?? []).map(
        (n) => n.kind,
      );
      if (!kinds.includes("credential_added"))
        fail("No credential_added notice in the notification log");
    },
  },
  {
    id: "approver.cooling-off",
    title: "A newly added passkey can't approve until its cooling-off period has passed",
    requirements: ["APR-9"],
    async run(ctx) {
      const policy = (await ctx.hook(ctx.config.hooks.policy_export)).json as {
        gate?: { credential_cooling_off_seconds?: number };
      } | null;
      if (!policy?.gate?.credential_cooling_off_seconds)
        skip("The policy sets no cooling-off period");
      const newId = await addSecondPasskey(ctx);
      const g = await ctx.gate(ctx.action());
      const attempt = await begin(ctx, g);
      const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt), {
        credentialId: newId,
      });
      const r = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g),
        attempt.csrf,
        attempt.options.json?.challenge_id,
        response,
      );
      if (ok(r)) fail("The new passkey approved within its cooling-off period");
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.page-headers",
    title: "The approval page can't be framed, cached or leak its URL",
    requirements: ["APR-10"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const { headers } = await lab(ctx).open(ctx.accounts.primary, continueOf(g));
      const csp = headers["content-security-policy"] ?? "";
      if (!csp) fail("No Content-Security-Policy");
      if (
        !/frame-ancestors\s+'none'/.test(csp) &&
        (headers["x-frame-options"] ?? "").toUpperCase() !== "DENY"
      ) {
        fail("Framing isn't blocked (frame-ancestors 'none' or X-Frame-Options: DENY)");
      }
      if ((headers["referrer-policy"] ?? "") !== "no-referrer")
        fail("Referrer-Policy isn't no-referrer");
      if (!/no-store/.test(headers["cache-control"] ?? "")) fail("Cache-Control lacks no-store");
    },
  },
  {
    id: "approver.csrf",
    title: "Approving needs the page's CSRF token",
    requirements: ["APR-10"],
    async run(ctx) {
      const g = await ctx.gate(ctx.action());
      const attempt = await begin(ctx, g);
      const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt));
      const r = await send(
        ctx,
        ctx.accounts.primary,
        ticketOf(g),
        null,
        attempt.options.json?.challenge_id,
        response,
      );
      if (ok(r)) fail("An approval without the CSRF token was accepted");
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.wrong-account-hidden",
    title: "To another account, a ticket looks the same as one that doesn't exist",
    requirements: ["APR-10"],
    async run(ctx) {
      const action: GatedAction = ctx.action();
      const g = await ctx.gate(action);
      const l = lab(ctx);
      const real = await l.open(ctx.accounts.secondary, continueOf(g));
      const fake = await l.open(
        ctx.accounts.secondary,
        continueOf(g).replace(ticketOf(g), `hitl_${randomBytes(32).toString("base64url")}`),
      );
      if (real.status < 400) fail(`Another account sees the ticket (${real.status})`);
      if (real.status !== fake.status)
        fail(`A real ticket (${real.status}) and a missing one (${fake.status}) look different`);
      if (action.resource_id && real.html.includes(action.resource_id))
        fail("The page shows the ticket's details to another account");
    },
  },
  {
    id: "approver.unusual-characters-blocked",
    title: "A summary with disguised characters can't be approved",
    requirements: ["APR-10"],
    async run(ctx) {
      const action =
        ctx.config.gated_actions.find((a) => a.state_change) ??
        skip("No gated action has a state_change configured");
      // The CSRF token from a page with an ordinary summary, before the change.
      const csrf = await lab(ctx).csrf(ctx.accounts.primary, continueOf(await ctx.gate(action)));
      const change = await ctx.send(action.state_change!, action, ctx.as.primary, "Acme \u202Edtl");
      if (!ok(change)) fail(`The state_change request gave ${change.status}`);
      const g = await ctx.gate(action);
      const attempt = await begin(ctx, g, ctx.accounts.primary, csrf);
      if (ok(attempt.options)) {
        const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt));
        const r = await send(
          ctx,
          ctx.accounts.primary,
          ticketOf(g),
          csrf,
          attempt.options.json?.challenge_id,
          response,
        );
        if (ok(r)) fail("A summary with a bidirectional-override character was approved");
      }
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.disallowed-profile-refused",
    title: "A passkey can't approve an action whose allowed profiles exclude it",
    requirements: ["APR-11"],
    async run(ctx) {
      const action =
        ctx.config.gated_actions.find((a) => a.profiles && !a.profiles.includes("webauthn")) ??
        skip("No gated action lists profiles without webauthn");
      const g = await ctx.gate(action);
      const attempt = await begin(ctx, g);
      if (ok(attempt.options)) {
        const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt));
        const r = await send(
          ctx,
          ctx.accounts.primary,
          ticketOf(g),
          attempt.csrf,
          attempt.options.json?.challenge_id,
          response,
        );
        if (ok(r))
          fail(
            `A passkey approved ${action.name}, which allows only ${action.profiles?.join(", ")}`,
          );
      }
      await stillPending(ctx, g);
    },
  },
  {
    id: "approver.policy-version-recorded",
    title: "A ticket records the policy version it was created under",
    requirements: ["APR-11"],
    async run(ctx) {
      const version = (
        (await ctx.hook(ctx.config.hooks.policy_export)).json as { version?: number } | null
      )?.version;
      const after = (await ctx.audit()).at(-1)?.seq ?? 0;
      const g = await ctx.gate(ctx.action());
      const record =
        (await ctx.audit(after)).find(
          (r) => r.event === "ticket_created" && r.ticket_id === ticketOf(g),
        ) ?? fail("No ticket_created audit record for the ticket");
      if (record.policy_version !== version)
        fail(
          `Recorded policy version ${JSON.stringify(record.policy_version)}, loaded ${JSON.stringify(version)}`,
        );
    },
  },
  {
    id: "approver.token-cannot-approve",
    title: "A bearer token can't approve, however it was issued (delegated authority)",
    requirements: ["APR-12"],
    async run(ctx) {
      const env = ctx.config.tokens?.valid_env ?? skip("No tokens.valid_env configured");
      const token = ctx.bearer(env);
      const g = await ctx.gate(ctx.action(), token);
      const d = approverDefaults(ctx.config);
      for (const which of ["options", "approve"] as const) {
        const r = await token.send(d.endpoint(which, ticketOf(g)), { method: "POST", body: {} });
        if (which === "approve" && ok(r)) fail("A bearer token approved the ticket");
        if (which === "options" && ok(r) && r.json?.options)
          fail("A bearer token was given approval options");
      }
      await stillPending(ctx, g, token);
    },
  },
  {
    id: "tickets.state-machine",
    title: "A declined ticket stays rejected: it can't be approved or redeemed",
    requirements: ["CORE-8"],
    async run(ctx) {
      const action = ctx.action();
      const g = await ctx.gate(action);
      // The CSRF token first: a declined page offers no action, and declining pauses new tickets (APR-7).
      const csrf = await lab(ctx).csrf(ctx.accounts.primary, continueOf(g));
      await ctx.driver.approve(ctx.accounts.primary, continueOf(g), "decline");
      for (let i = 0; i < 20 && (await stateOf(ctx, g)) === "pending"; i++)
        await new Promise((r) => setTimeout(r, 250));
      if ((await stateOf(ctx, g)) !== "rejected")
        fail(`After declining, the ticket is ${await stateOf(ctx, g)}`);
      const attempt = await begin(ctx, g, ctx.accounts.primary, csrf);
      if (ok(attempt.options)) {
        const response = await lab(ctx).assert(ctx.accounts.primary, optionsOf(attempt));
        const r = await send(
          ctx,
          ctx.accounts.primary,
          ticketOf(g),
          csrf,
          attempt.options.json?.challenge_id,
          response,
        );
        if (ok(r)) fail("A declined ticket was approved");
      }
      const redeem = await ctx.redeem(action, ticketOf(g));
      if (redeem.json?.reason !== "rejected")
        fail(
          `Redeeming the declined ticket gave ${JSON.stringify(redeem.json?.reason ?? redeem.status)}`,
        );
    },
  },
];

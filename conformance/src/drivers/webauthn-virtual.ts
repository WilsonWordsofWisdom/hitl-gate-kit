/// <reference lib="dom" />
// (The DOM types are for the code passed to page.evaluate, which runs in the browser.)
// The webauthn-virtual driver: a real browser (Playwright, Chromium) with a virtual
// authenticator, driving the service's own registration endpoints and approval page.
// One browser context per account, so each keeps its passkey and its own session.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { HgkConfig } from "../config/load.ts";
import { Client } from "../runner/http.ts";
import { DriverError, approverDefaults, type AccountCredentials, type Driver } from "./driver.ts";

interface Seat {
  context: BrowserContext;
  page: Page;
}

export class WebAuthnVirtualDriver implements Driver {
  private browser: Browser | null = null;
  private readonly seats = new Map<string, Seat>();
  private readonly config: HgkConfig;
  private readonly d: ReturnType<typeof approverDefaults>;

  constructor(config: HgkConfig) {
    this.config = config;
    this.d = approverDefaults(config);
  }

  /** A signed-in browser context with a virtual authenticator, for one account. */
  private async seat(account: AccountCredentials): Promise<Seat> {
    const existing = this.seats.get(account.name);
    if (existing) return existing;
    // HGK_BROWSER_CHANNEL=chrome uses an installed Chrome instead of Playwright's download.
    const channel = process.env.HGK_BROWSER_CHANNEL;
    this.browser ??= await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
    const context = await this.browser.newContext();
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    // Its own session: sign in over HTTP, then hand the cookies to the browser.
    const client = new Client(this.config.target.base_url);
    const signedIn = await client.signIn(this.config.sign_in.path, {
      [this.config.sign_in.username_field]: account.username,
      [this.config.sign_in.password_field]: account.password,
    });
    if (!signedIn)
      throw new DriverError(`The ${account.name} account couldn't sign in in the browser`);
    await context.addCookies(
      [...client.cookies].map(([name, value]) => ({
        name,
        value,
        url: this.config.target.base_url,
      })),
    );
    const seat = { context, page };
    this.seats.set(account.name, seat);
    return seat;
  }

  async enrol(account: AccountCredentials, enrolmentCode: string): Promise<void> {
    const { page } = await this.seat(account);
    await page.goto(new URL("/", this.config.target.base_url).toString());
    // Runs in the page, on the service's origin: the browser's own WebAuthn does the work.
    const result = await page.evaluate(
      async ({ optionsPath, verifyPath, code }) => {
        const b64 = (b: ArrayBuffer) =>
          btoa(String.fromCharCode(...new Uint8Array(b)))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
        const unb64 = (s: string) =>
          Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
        const post = (path: string, body: unknown) =>
          fetch(path, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
        const o = await post(optionsPath, { enrolment_code: code });
        if (!o.ok) return `registration options: ${o.status}`;
        const { options, challenge_id } = (await o.json()) as {
          options: {
            challenge: string;
            user: { id: string; name: string; displayName: string };
            excludeCredentials?: { id: string; type: "public-key" }[];
          } & Record<string, unknown>;
          challenge_id: string;
        };
        const cred = (await navigator.credentials.create({
          publicKey: {
            ...(options as unknown as PublicKeyCredentialCreationOptions),
            challenge: unb64(options.challenge),
            user: { ...options.user, id: unb64(options.user.id) },
            excludeCredentials: (options.excludeCredentials ?? []).map((c) => ({
              ...c,
              id: unb64(c.id),
            })),
          },
        })) as PublicKeyCredential;
        const r = cred.response as AuthenticatorAttestationResponse;
        const response = {
          id: cred.id,
          rawId: b64(cred.rawId),
          type: cred.type,
          authenticatorAttachment: cred.authenticatorAttachment,
          clientExtensionResults: cred.getClientExtensionResults(),
          response: {
            clientDataJSON: b64(r.clientDataJSON),
            attestationObject: b64(r.attestationObject),
            transports: r.getTransports(),
          },
        };
        const v = await post(verifyPath, { challenge_id, response });
        return v.ok ? "ok" : `registration verify: ${v.status}`;
      },
      {
        optionsPath: this.d.registerOptions,
        verifyPath: this.d.registerVerify,
        code: enrolmentCode,
      },
    );
    if (result !== "ok") {
      // A 403 at verify usually means the account still has a passkey from an earlier run:
      // each run's virtual authenticator needs a fresh first passkey (APR-5).
      const hint = result.endsWith(": 403")
        ? ". The account may still have a passkey from an earlier run; reset the test accounts."
        : "";
      throw new DriverError(
        `Couldn't enrol a passkey for the ${account.name} account (${result})${hint}`,
      );
    }
  }

  async approve(
    account: AccountCredentials,
    continueUrl: string,
    choice: "approve" | "decline" = "approve",
  ) {
    const { page } = await this.seat(account);
    await page.goto(continueUrl);
    const button = choice === "approve" ? this.d.approveButton : this.d.declineButton;
    const target = page.locator(button);
    if ((await target.count()) === 0)
      throw new DriverError(`No ${choice} button (${button}) on the approval page`);
    // Wait for the request the click leads to (".../approve" or ".../decline"). The
    // runner then checks the ticket's state, which is what counts.
    const done = page
      .waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/${choice}`),
        {
          timeout: 15_000,
        },
      )
      .catch(() => null);
    await target.click();
    await done;
  }

  async close() {
    await this.browser?.close();
    this.browser = null;
    this.seats.clear();
  }
}

/// <reference lib="dom" />
// (The DOM types are for the code passed to page.evaluate, which runs in the browser.)
// The webauthn-virtual driver: a real browser (Playwright, Chromium) with a virtual
// authenticator, driving the service's own registration endpoints and approval page.
// One browser context per account, so each keeps its passkey and its own session.
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright";
import type { HgkConfig } from "../config/load.ts";
import { Client, csrfPolicy } from "../runner/http.ts";
import {
  DriverError,
  approverDefaults,
  type AccountCredentials,
  type Driver,
  type LabReply,
  type WebAuthnLab,
} from "./driver.ts";

interface Seat {
  context: BrowserContext;
  page: Page;
  cdp: CDPSession;
  authenticatorId: string;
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
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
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
    const seat = { context, page, cdp, authenticatorId };
    this.seats.set(account.name, seat);
    return seat;
  }

  async enrol(account: AccountCredentials, enrolmentCode: string): Promise<void> {
    const { page } = await this.seat(account);
    const csrf = this.config.csrf;
    // The page that carries the CSRF token, if the service needs one (config: csrf).
    await page.goto(new URL(csrf?.page ?? "/", this.config.target.base_url).toString());
    // Runs in the page, on the service's origin: the browser's own WebAuthn does the work.
    const result = await page.evaluate(
      async ({ optionsPath, verifyPath, code, csrfHeader, csrfMeta }) => {
        const b64 = (b: ArrayBuffer) =>
          btoa(String.fromCharCode(...new Uint8Array(b)))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
        const unb64 = (s: string) =>
          Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
        const token = csrfMeta
          ? document.querySelector(`meta[name="${csrfMeta}"]`)?.getAttribute("content")
          : null;
        const post = (path: string, body: unknown) =>
          fetch(path, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(csrfHeader && token ? { [csrfHeader]: token } : {}),
            },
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
        csrfHeader: csrf ? (csrf.header ?? "X-CSRF-Token") : null,
        csrfMeta: csrf ? (csrf.meta ?? "csrf-token") : null,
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

  /** Lower-level steps for the approver tests (HGK-Approver); see WebAuthnLab. */
  readonly lab: WebAuthnLab = {
    open: async (account, url) => {
      const { page } = await this.seat(account);
      const res = await page.goto(url);
      return {
        status: res?.status() ?? 0,
        headers: (await res?.allHeaders()) ?? {},
        html: await page.content(),
      };
    },
    csrf: async (account, continueUrl) => {
      const { page } = await this.seat(account);
      await page.goto(continueUrl);
      let token = "";
      // Read the token from the page's own first POST, then stop that request.
      await page.route("**/*", async (route) => {
        const r = route.request();
        if (r.method() === "POST" && !token) {
          token = (await r.allHeaders())["x-csrf-token"] ?? "";
          return route.abort();
        }
        return route.continue();
      });
      const button =
        (await page.locator(this.d.approveButton).count()) > 0
          ? this.d.approveButton
          : this.d.declineButton;
      if ((await page.locator(button).count()) > 0) {
        await page.locator(button).click();
        const deadline = Date.now() + 5_000;
        while (!token && Date.now() < deadline) await page.waitForTimeout(50);
      }
      await page.unroute("**/*");
      return token;
    },
    post: async (account, path, body, headers = {}) => {
      const page = await this.onOrigin(account);
      // The service's CSRF token (config: csrf), except on the approval endpoints, which have
      // their own token and rules (APR-10).
      const csrf = csrfPolicy(this.config);
      const wanted = csrf && !csrf.skip.some((p) => path.startsWith(p)) ? csrf : null;
      return page.evaluate(
        async ({ path, body, headers, wanted }) => {
          const token = wanted
            ? new DOMParser()
                .parseFromString(await (await fetch(wanted.page)).text(), "text/html")
                .querySelector(`meta[name="${wanted.meta}"]`)
                ?.getAttribute("content")
            : null;
          const has = (n: string) => Object.keys(headers).some((h) => h.toLowerCase() === n);
          const r = await fetch(path, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(wanted && token && !has(wanted.header.toLowerCase())
                ? { [wanted.header]: token }
                : {}),
              ...headers,
            },
            body: JSON.stringify(body),
          });
          const text = await r.text();
          let json: Record<string, unknown> | null = null;
          try {
            json = JSON.parse(text) as Record<string, unknown>;
          } catch {
            // not JSON
          }
          const reply: LabReply = { status: r.status, json };
          return reply;
        },
        {
          path,
          body,
          headers,
          wanted: wanted && { page: wanted.page, meta: wanted.meta, header: wanted.header },
        },
      );
    },
    assert: async (account, options, o = {}) => {
      const seat = await this.seat(account);
      const page = await this.onOrigin(account);
      await seat.cdp.send("WebAuthn.setUserVerified", {
        authenticatorId: seat.authenticatorId,
        isUserVerified: o.userVerified ?? true,
      });
      try {
        return await page.evaluate(
          async ({ options, credentialId, userVerified }) => {
            const b64 = (b: ArrayBuffer) =>
              btoa(String.fromCharCode(...new Uint8Array(b)))
                .replace(/\+/g, "-")
                .replace(/\//g, "_")
                .replace(/=+$/, "");
            const unb64 = (s: string) =>
              Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
                c.charCodeAt(0),
              );
            const opts = options as {
              challenge: string;
              allowCredentials?: { id: string; type: "public-key" }[];
            } & Record<string, unknown>;
            const allow = credentialId
              ? [{ id: credentialId, type: "public-key" as const }]
              : (opts.allowCredentials ?? []);
            const cred = (await navigator.credentials.get({
              publicKey: {
                ...(opts as unknown as PublicKeyCredentialRequestOptions),
                challenge: unb64(opts.challenge),
                // Verified unless the test asks otherwise; "discouraged" gets an unverified
                // assertion (UV flag clear) for the server to refuse, where "preferred" throws.
                userVerification: userVerified ? "preferred" : "discouraged",
                allowCredentials: allow.map((c) => ({ ...c, id: unb64(c.id) })),
              },
            })) as PublicKeyCredential;
            const r = cred.response as AuthenticatorAssertionResponse;
            return {
              id: cred.id,
              rawId: b64(cred.rawId),
              type: cred.type,
              authenticatorAttachment: cred.authenticatorAttachment,
              clientExtensionResults: cred.getClientExtensionResults(),
              response: {
                clientDataJSON: b64(r.clientDataJSON),
                authenticatorData: b64(r.authenticatorData),
                signature: b64(r.signature),
                ...(r.userHandle ? { userHandle: b64(r.userHandle) } : {}),
              },
            };
          },
          { options, credentialId: o.credentialId ?? null, userVerified: o.userVerified ?? true },
        );
      } finally {
        await seat.cdp.send("WebAuthn.setUserVerified", {
          authenticatorId: seat.authenticatorId,
          isUserVerified: true,
        });
      }
    },
    register: async (account, options) => {
      const page = await this.onOrigin(account);
      return page.evaluate(async (options) => {
        const b64 = (b: ArrayBuffer) =>
          btoa(String.fromCharCode(...new Uint8Array(b)))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
        const unb64 = (s: string) =>
          Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
        const o = options as {
          challenge: string;
          user: { id: string; name: string; displayName: string };
          excludeCredentials?: { id: string; type: "public-key" }[];
        } & Record<string, unknown>;
        const cred = (await navigator.credentials.create({
          publicKey: {
            ...(o as unknown as PublicKeyCredentialCreationOptions),
            challenge: unb64(o.challenge),
            user: { ...o.user, id: unb64(o.user.id) },
            // A second passkey on the same authenticator, for the APR-9 tests. Not
            // discoverable: a discoverable one would replace the account's first passkey
            // (one resident credential per site and user), leaving nothing to approve with.
            excludeCredentials: [],
            authenticatorSelection: { residentKey: "discouraged", userVerification: "required" },
          },
        })) as PublicKeyCredential;
        const r = cred.response as AuthenticatorAttestationResponse;
        return {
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
      }, options);
    },
  };

  /** The account's page, on the target's origin (so fetch sends its cookies). */
  private async onOrigin(account: AccountCredentials): Promise<Page> {
    const { page } = await this.seat(account);
    if (
      new URL(page.url() === "about:blank" ? "http://x" : page.url()).origin !==
      new URL(this.config.target.base_url).origin
    ) {
      await page.goto(new URL("/", this.config.target.base_url).toString());
    }
    return page;
  }

  async close() {
    await this.browser?.close();
    this.browser = null;
    this.seats.clear();
  }
}

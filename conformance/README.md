# HGK conformance suite

**Status:** Draft · **Version:** 0.1.0-draft

Black-box tests that a service's gate holds, against the [HGK specification](../spec/index.md). The suite talks to your service only over HTTP and a browser, as an agent would, so it works whatever your system is built with.

It is being built in steps (implementation plan K3). **Available now:** the configuration format and its checks, the production guard, the test runner, the two approver drivers, and the test catalogue: 76 tests for every Level 1 and Level 2 requirement; the reports (HTML, JSON and JUnit XML) with each test's requests and responses, secrets redacted; and the Docker image (built and tested in CI; published with the v0.1 release).

## Adopting the suite

Who this is for: a developer connecting their own service to the suite. At the end you have a checked `hgk.config.yaml` and know what your service must provide. The full implementation guide (how to build the gate itself, per stack) comes in K5.

### 1. What your service needs

| Need | Why | Ready to build? |
|---|---|---|
| **A test environment** the suite can reach: `https`, or `http` on localhost | The suite creates tickets, enrols passkeys and floods rate limits. Never point it at production | Yes |
| **Username and password sign-in** through a form at one path | The suite signs in as your test accounts by submitting the two form fields you name. v0.1 supports this sign-in method only | Yes |
| **Two test accounts** | To check that one account can't see, approve or redeem the other's tickets (CORE-4, CORE-10, APR-2) | Yes |
| **Passkey (WebAuthn) approval** on your approval page, or a person to approve by hand | The `webauthn-virtual` driver approves with a virtual authenticator in a browser; the `manual` driver waits for a person | Yes |
| **Gated actions over HTTP with JSON bodies** that answer with the gated response | The tests send each action, expect the response in [HGK-Core section 5](../spec/HGK-Core.md), then approve and retry | Yes |
| **Test-mode hooks** (section 4) | Some requirements can't be observed from outside without them | Yes: contract in [`schemas/openapi.yaml`](../schemas/openapi.yaml) |
| **The suite's attestation key, trusted in test mode only** | Critical actions need an attested passkey (APR-8). The `webauthn-virtual` driver's passkeys attest with Chrome's virtual-authenticator key, [`fixtures/test-attestation-key.pem`](fixtures/test-attestation-key.pem); its private key is public, so trust it only while the test-mode hooks are on | Yes |

### 2. Describe your service

Copy [`hgk.config.sample.yaml`](hgk.config.sample.yaml) to `hgk.config.yaml` and fill it in. Every field is in the [reference](#5-config-reference) below; the schema is [`../schemas/hgk-config.schema.json`](../schemas/hgk-config.schema.json).

Put the two test accounts' usernames and passwords, and the test key, in the environment variables the config names. **Credentials never go in the file:** the schema refuses them, so a config can be shared or committed safely.

### 3. Map your actions

`gated_actions` lists your own actions; the suite runs the same tests against each. For each one:

- **`name`** is the action's name in your policy (HGK-Policy), so the suite can match it to your exported policy.
- **`method`** and **`path`** are the route that performs it; `{resource_id}` in the path is replaced with `resource_id`.
- **`resource_id`** must belong to the **primary** test account. The suite also tries it as the secondary account and expects a refusal.
- **`body`** is the JSON the action needs to succeed. The suite changes values in it after approval and expects `payload_mismatch` (CORE-11), so use a body your service validates.
- **`critical: true`** marks a critical action in your policy. List at least one, so the critical-action tests (CORE-3, CORE-16) have something to run against.

You don't need to list every action: one per kind of decision in your policy (gated, critical) is enough. Actions should be safe to perform repeatedly in the test environment.

### 4. Test-mode hooks

Your service exposes these in its **test environment only**, at the paths you give under `hooks`. The contract (requests, responses, errors) is in [`../schemas/openapi.yaml`](../schemas/openapi.yaml), tag "Test-mode hooks", and [`examples/broken-service`](../examples/broken-service/README.md) implements it as a reference to copy (`src/service.ts`, "test-mode hooks").

| Hook | Lets the suite check |
|---|---|
| `enrolment_code` | Issue a one-time enrolment code for a test account, so the suite can enrol a passkey (APR-5) |
| `policy_export` | Read the policy the service loaded (POL-1) |
| `audit_export` | Read audit records as written (HGK-Audit) |
| `notification_log` | Read notices sent to the test accounts, such as passkey changes (APR-9) |
| `reset` (optional, recommended) | Return a test account and its test data to their starting state before a run, so the suite can run again against the same environment; with `scope: "tickets"` it keeps the passkeys, and the suite uses that between tests. Without it, reset or redeploy the test environment between runs |
| `inject` (optional) | Turn failures on and off: decision errors (CORE-3), audit write failures (AUD-5), the policy-engine stub (POL-2). Without it, those tests are skipped |
| `ticket_lifetime_seconds` | Not a path: the shortened ticket lifetime your test mode uses, so expiry is tested in seconds (CORE-7) |

**Rules every hook follows:**

- The hooks exist only in test mode. Your service must refuse to start in test mode when it is marked as production, and a request must never be able to turn test mode on.
- Every call carries an `HGK-Test-Key` header. Compare it in constant time with a key from your service's environment, and give the same `404` for a missing or wrong key as for test mode being off, so the hooks can't be discovered. The suite reads the key from the environment variable named in `hooks.test_key_env`.
- Hooks only read state or inject failures. They never approve, redeem or change a ticket, and never sign anyone in.

### 5. Config reference

| Field | Required | Meaning |
|---|---|---|
| `version` | Yes | Always `1` |
| `target.base_url` | Yes | Your test environment's origin: scheme, host and port. No path, and no user name or password |
| `target.environment` | Yes | `test`, `staging` or `production`. Production is refused without `--allow-production` |
| `sign_in.path` | Yes | Where the sign-in form posts |
| `sign_in.username_field`, `sign_in.password_field` | Yes | The form's field names |
| `accounts.primary`, `accounts.secondary` | Yes | Each names two environment variables: `username_env` and `password_env` |
| `approver.driver` | Yes | `webauthn-virtual` (a browser with a virtual authenticator approves on your real approval page) or `manual` (the suite prints each approval link and waits for a person) |
| `approver.register_options`, `approver.register_verify` | No (`/webauthn/register/options`, `/webauthn/register/verify`) | Where the driver enrols each run's test passkeys; contract in `schemas/openapi.yaml`, tag Approval |
| `approver.approve_button`, `approver.decline_button` | No (`#approve`, `#decline`) | CSS selectors of your approval page's buttons |
| `approver.manual_timeout_seconds` | No (300) | How long the manual driver waits for a person |
| `approver.endpoints.options`, `.approve`, `.decline` | No (`/approve/{ticket_id}/webauthn/options`, `/approve/{ticket_id}/approve`, `/approve/{ticket_id}/decline`) | Your approval page's endpoints, with `{ticket_id}`. The approver tests call them directly from the browser, on your origin, to send what your page itself wouldn't (another ticket's assertion, no user verification, no CSRF token) |
| `approver.credential_add` | No | Your gated route for adding a passkey to a signed-in account (APR-9); in its body, `"{challenge_id}"` and `"{registration}"` are replaced with the registration challenge and the browser's registration response. Without it, the credential tests are skipped |
| `gate.status` | No (403) | The status of your gated response: `403`, `401` or `202` |
| `gate.observe_mode` | No (false) | Set to `true` for a run against your service in observe mode: the suite then runs only the observe-mode test (CORE-16). If your service supports observe mode, run the suite a second time with it on; otherwise leave this out, and CORE-16 is not applicable |
| `gate.external_policy_engine` | No (false) | Whether an external policy engine takes part; if not, POL-2's tests are skipped |
| `gate.audit_store` | No | `chained` (the suite checks the chain) or `append_only` (the assessor checks the store; the test is not applicable) (AUD-4). Without it, the test is skipped |
| `gate.rate_limits.ticket_creation_per_minute`, `gate.rate_limits.approval_attempts_per_minute` | No | Your test environment's limits: the suite sends one request more and expects `rate_limited` (CORE-15). Without them, those tests are skipped |
| `hooks.test_key_env` | Yes | The environment variable holding the `HGK-Test-Key` value |
| `hooks.enrolment_code`, `hooks.policy_export`, `hooks.audit_export`, `hooks.notification_log` | Yes | The test-mode hooks above |
| `hooks.inject` | No | The failure-injection hook; without it, the CORE-3, AUD-5 and POL-2 tests are skipped |
| `hooks.reset` | No (recommended) | The reset hook; without it, only the first run against an environment can enrol its test passkeys |
| `hooks.ticket_lifetime_seconds` | No | Your test mode's shortened ticket lifetime |
| `gated_actions[]` | Yes (at least one) | `name`, `method`, `path`, and optionally `resource_id`, `body`, `critical` |
| `gated_actions[].alternate_paths` | No | Other routes that perform the same action (another method, API version or client); each must be gated or refused (CORE-1). Without it, that test is skipped |
| `gated_actions[].profiles` | No | The approval profiles your policy allows for the action (`webauthn`, `oidc`, `ciba`). List one action whose profiles exclude `webauthn`, and the suite checks a passkey can't approve it (APR-11) |
| `gated_actions[].state_change` | No | An allowed request that changes the resource's stored state; `{marker}` in its body is replaced with text the suite then looks for in messages (CORE-11, CORE-14). Without it, those tests are skipped |
| `unlisted_action` | No | A state-changing route your policy doesn't list, which must be denied (CORE-2) |
| `tokens.valid_env`, `tokens.foreign_env`, `tokens.delegated_env`, `tokens.other_actor_env` | No | Environment variables holding bearer tokens for the primary account: one for this service, one for another service, and two RFC 8693 delegated tokens with different actors (CORE-10, ACT-4). Without them, those tests are skipped; without `delegated_env`, ACT-4 is not applicable (your service doesn't accept delegated tokens) |
| `actor.declare_headers` | No | Headers by which a requester declares itself an agent on your service, for example `X-Agent: "1"` (ACT-2, ACT-3, APR-6). Without them, those tests are skipped |
| `actor.suspicious_headers` | No | Headers whose behaviour signals pass your score threshold, including raw data such as keystroke timings that audit records must not keep (ACT-2, AUD-6). Without them, those tests are skipped |
| `observe.notices` | For an observe-mode run | A page or API path that announces observe mode to signed-in users, showing its end time as an RFC 3339 date-time, for example in a `<time datetime>` attribute (CORE-16) |
| `observe.toggle_probes` | No | Requests that might turn observe mode on or change it, such as your admin routes; sent as the primary account, none may change it (CORE-16) |

### 6. Check the config

```sh
node src/cli.ts check-config --config hgk.config.yaml
```

Each problem is reported with its field, for example `approver.driver: must be one of "webauthn-virtual", "manual"`. Unset environment variables are named, never shown. Exit codes: 0 valid, 1 invalid or refused, 2 usage error.

**Test environments only.** The suite refuses a target whose config says `environment: production` unless you pass `--allow-production` on the command line. The config file can't authorise itself.

### 7. Run the suite

```sh
node src/cli.ts run --config hgk.config.yaml --require-level 1
```

The suite signs in both test accounts, resets them (if `hooks.reset` is set), enrols a passkey for each through your registration endpoints, then runs each test and prints one line per test with its requirement IDs, and a verdict:

```text
✓ PASS  tickets.single-use-concurrent  [CORE-9]
HGK Level 1: FAIL (23 not passed yet) · Level 2: FAIL (37 not passed yet) · 3 pass, 0 fail, 0 skip
```

A level is met only when every requirement it needs has passed; untested requirements count against it, so no level can be met until the catalogue is complete (K3-d).

**Reports.** Add `--report-dir reports` to write three files there, also when the run couldn't start:

| File | For |
|---|---|
| `hgk-report.html` | People: the verdict, each level and what blocks it, warnings, and every requirement with its tests. One file with no external requests, so it can be attached to an assessment |
| `hgk-results.json` | Tools: the same run as data (format `hgk-conformance-report/0.1`) |
| `junit.xml` | CI systems that show test results; `n/a` tests are reported as skipped |

The reports name the config file and its SHA-256, not its path or contents. Each test's **evidence** is the HTTP requests the suite made and the responses it got (the first 8 and last 2, with a count of the rest; bodies cut at 2,000 characters). The browser's own requests on your approval page aren't recorded. **Redacted** (`[redacted]`), in evidence and in each test's reason:

- the `Authorization`, `Cookie`, `Set-Cookie`, `HGK-Test-Key` and `HITL-Ticket` headers;
- body fields holding passwords, codes, tokens, secrets, CSRF tokens and WebAuthn responses or signatures, including your `sign_in.password_field`;
- the values of the account passwords, the test key and the tokens the config names, wherever they appear, and anything shaped like a JWT.

Ticket IDs in response bodies are kept: they're needed to read the evidence, and each is single-use, bound to its session and expired or reset by the end of the run. Review a report before sharing it outside your organisation: your service's replies may hold other data. Report files are listed in `.gitignore`: don't commit them to a public repository.

**Warnings** show allowed but not recommended choices, for example a policy allowing more than 5 failed approval attempts per ticket (CORE-19). They don't change the level.

Exit codes: 0 the required level is met (without `--require-level`: no test failed); 1 not met, or a test failed; 2 usage error; 3 the run could not start (target unreachable, sign-in, hooks or enrolment failed), with the reason printed.

### 8. Or run it with Docker

The image holds the suite, Node and the browser, so you need only Docker, your config file and the environment variables it names. Build it from the repository root (it is published with the v0.1 release as `ghcr.io/wilsonwordsofwisdom/hgk-conformance`):

```sh
docker build -f conformance/Dockerfile -t hgk-conformance .
docker run --rm --network host \
  -v "$PWD/hgk.config.yaml:/config/hgk.config.yaml:ro" \
  -v "$PWD/reports:/reports" \
  --env-file hgk.env \
  hgk-conformance run --require-level 1 --report-dir /reports
```

- **Config:** mounted at `/config/hgk.config.yaml`, which the image uses when `--config` is left out.
- **Environment:** `hgk.env` holds the variables your config names, one `NAME=value` per line. Keep it out of version control.
- **Network:** a target on `http://localhost` (passkeys need `https` or `localhost`) is reached through `--network host`. That works on Linux; on Docker Desktop, turn on host networking in its settings first. A target on `https` needs no special network option.
- **Reports:** the image runs as an unprivileged user, so the reports folder must be writable by it (for example `chmod 0777 reports` on Linux).

`scripts/image-self-test.sh` runs the image against `broken-service` this way, and CI runs it on every pull request.

**Skipped tests count against a level.** A test skips, with its reason, when its input isn't configured (for example no `tokens`), so configure everything you can. A test is **not applicable** (`n/a`) when its requirement covers a feature your service doesn't offer (observe mode, delegated tokens, device mode, an append-only audit store); a requirement whose tests are all `n/a` doesn't count against a level. **Test-mode limits:** a run creates many tickets. Set test-mode rate limits of at least 30 a minute and declare them in `gate.rate_limits`; the reset hook, called between tests, must also clear the per-network-address counters, since the suite's requests all come from one address.

**Browser:** the `webauthn-virtual` driver uses Playwright's Chromium. Install it once with `npx playwright install --only-shell chromium`, or set `HGK_BROWSER_CHANNEL=chrome` to use an installed Google Chrome. The Docker image includes it.

## Develop

Needs Node 26 (see `.nvmrc`). TypeScript runs directly on Node, so there is no build step.

```sh
npm ci                # install exactly what package-lock.json lists
npm run format:check  # Prettier
npm run lint          # ESLint with typescript-eslint (type-aware)
npm run typecheck     # tsc --noEmit
npm test              # Vitest
```

`.npmrc` turns off install scripts and saves exact versions. Before adding a dependency, check it on the registry (age, downloads, maintainers, source repository) and record why in the pull request; CI runs dependency review on every change to `package-lock.json`.

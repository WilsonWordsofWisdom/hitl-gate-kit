# HGK conformance suite

**Status:** Draft · **Version:** 0.1.0-draft

Black-box tests that a service's gate holds, against the [HGK specification](../spec/index.md). The suite talks to your service only over HTTP and a browser, as an agent would, so it works whatever your system is built with.

It is being built in steps (implementation plan K3). **Available now:** the configuration format, its checks and the production guard. **Coming:** the test runner, approver drivers, test catalogue, reports and Docker image. This page says which parts are not ready yet.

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
| **Test-mode hooks** (section 4) | Some requirements can't be observed from outside without them | **Not yet:** the contract is defined in K3-b |

### 2. Describe your service

Copy [`hgk.config.sample.yaml`](hgk.config.sample.yaml) to `hgk.config.yaml` and fill it in. Every field is in the [reference](#5-config-reference) below; the schema is [`../schemas/hgk-config.schema.json`](../schemas/hgk-config.schema.json).

Put the two test accounts' usernames and passwords in the environment variables the config names. **Credentials never go in the file:** the schema refuses them, so a config can be shared or committed safely.

### 3. Map your actions

`gated_actions` lists your own actions; the suite runs the same tests against each. For each one:

- **`name`** is the action's name in your policy (HGK-Policy), so the suite can match it to your exported policy.
- **`method`** and **`path`** are the route that performs it; `{resource_id}` in the path is replaced with `resource_id`.
- **`resource_id`** must belong to the **primary** test account. The suite also tries it as the secondary account and expects a refusal.
- **`body`** is the JSON the action needs to succeed. The suite changes values in it after approval and expects `payload_mismatch` (CORE-11), so use a body your service validates.
- **`critical: true`** marks a critical action in your policy. List at least one, so the critical-action tests (CORE-3, CORE-16) have something to run against.

You don't need to list every action: one per kind of decision in your policy (gated, critical) is enough. Actions should be safe to perform repeatedly in the test environment.

### 4. Test-mode hooks

Your service exposes these in its **test environment only**, at the paths you give under `hooks`. They must be impossible to turn on in production.

| Hook | Lets the suite check |
|---|---|
| `enrolment_code` | Issue a one-time enrolment code for a test account, so the suite can enrol a passkey (APR-5) |
| `policy_export` | Read the policy the service loaded (POL-1) |
| `audit_export` | Read audit records as written (HGK-Audit) |
| `notification_log` | Read notices sent to the test accounts, such as passkey changes (APR-9) |
| `ticket_lifetime_seconds` | Not a path: the shortened ticket lifetime your test mode uses, so expiry is tested in seconds (CORE-7) |

**Don't build these yet.** Their exact requests, responses and protection are defined in K3-b, together with `examples/broken-service`, which implements them as a reference to copy. The hooks for injecting failures (CORE-3, POL-2, AUD-5) are defined there too.

### 5. Config reference

| Field | Required | Meaning |
|---|---|---|
| `version` | Yes | Always `1` |
| `target.base_url` | Yes | Your test environment's origin: scheme, host and port. No path, and no user name or password |
| `target.environment` | Yes | `test`, `staging` or `production`. Production is refused without `--allow-production` |
| `sign_in.path` | Yes | Where the sign-in form posts |
| `sign_in.username_field`, `sign_in.password_field` | Yes | The form's field names |
| `accounts.primary`, `accounts.secondary` | Yes | Each names two environment variables: `username_env` and `password_env` |
| `approver.driver` | Yes | `webauthn-virtual` or `manual` |
| `gate.status` | No (403) | The status of your gated response: `403`, `401` or `202` |
| `gate.observe_mode` | No (false) | Whether your service supports observe mode; if not, its tests are skipped (CORE-16) |
| `gate.external_policy_engine` | No (false) | Whether an external policy engine takes part; if not, POL-2's tests are skipped |
| `gate.audit_store` | No | `chained` (the suite checks the chain) or `append_only` (the assessor checks the store) (AUD-4) |
| `gate.rate_limits.ticket_creation_per_minute`, `gate.rate_limits.approval_attempts_per_minute` | No | Your limits, so the suite knows when to expect `rate_limited` (CORE-15) |
| `hooks.*` | Yes (four paths) | The test-mode hooks above |
| `hooks.ticket_lifetime_seconds` | No | Your test mode's shortened ticket lifetime |
| `gated_actions[]` | Yes (at least one) | `name`, `method`, `path`, and optionally `resource_id`, `body`, `critical` |

### 6. Check the config

```sh
node src/cli.ts check-config --config hgk.config.yaml
```

Each problem is reported with its field, for example `approver.driver: must be one of "webauthn-virtual", "manual"`. Unset environment variables are named, never shown. Exit codes: 0 valid, 1 invalid or refused, 2 usage error.

**Test environments only.** The suite refuses a target whose config says `environment: production` unless you pass `--allow-production` on the command line. The config file can't authorise itself.

### 7. Run the suite

Not yet available: the runner arrives in K3. It will run from a Docker image with only your config mounted, and produce JUnit, JSON and HTML reports.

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

# HITL Gate Kit: Implementation plan

**Prototype** means [systemsideHITL](https://github.com/WilsonWordsofWisdom/systemsideHITL). Each step ends with a check that proves it is done.

**Rules throughout:**

- Test-first for anything that enforces a requirement.
- No secrets, live test data, results files or unreviewed research notes in this public repository.
- Third-party GitHub Actions pinned to commit SHAs; every CI or build change flagged for owner review.
- Tests are never deleted or weakened to make CI pass.
- Push, release and publishing are human-gated.

## Owner decisions needed

| # | Needed by | Decision | Status |
|---|---|---|---|
| O4 | K3 | Container registry name for the suite image | **Decided (2026-12-11):** `ghcr.io/wilsonwordsofwisdom/hgk-conformance` |
| O6 | v0.2 | Two identity providers to validate the OIDC step-up profile | **Open** |

## K0. Prerequisites

**Repo:** Owner, Prototype · **Effort:** owner time

1. Decide O1 and O2 and log them in [decisions.md](decisions.md). → verify: decisions logged before anything beyond these planning docs is pushed. **Done (2026-11-28).**
2. More Phase 6 runs in the prototype: Muse in enforce through to payment; prompts P2 and P3; the covert variant (`SELF_DECLARE_UI=off`); at least two more agents. → verify: results files merged in the prototype (they stay there; the guide uses summaries only).

## K1. Foundations

**Repo:** Kit · **Effort:** 2-3 days

1. Living docs: `PRD.md`, `decisions.md`, `architecture.md`, `design.md`, this plan. → verify: owner sign-off (O3). **Done (2026-11-28).**
2. Traceability runs through the requirement index (K2 step 5), and each PRD journey names how it is checked (PRD section 4). → verify: every PRD journey has a "Checked by" entry. **Done (2026-11-28).**
3. Mockups of the conformance report and the reference approval page ([design.md](design.md) sections 1 and 3). → verify: owner sign-off. **Done (2026-11-28, PR #4).**
4. Repository hygiene: `SECURITY.md` (GitHub private vulnerability reporting), `CONTRIBUTING.md`, `CODEOWNERS`, `CHANGELOG.md`, issue and pull-request templates, `.gitignore` covering `.env`, results and reports. No `LICENSE-spec`: the MIT `LICENSE` covers code and text (O1). `.env.example` is added with the first component that reads environment variables. → verify: files present; nothing in the repository holds a real secret. **Done (2026-11-28).**
5. CI skeleton: Markdown lint, secret scan (gitleaks), dependency review on pull requests, static analysis (CodeQL, scanning the workflows until there is code); all actions pinned to SHAs, with Dependabot proposing updates. Schema validation joins in K2 and TypeScript format, lint and typecheck in K3, when there is something to check. → verify: CI green on a pull request. **Done (2026-11-28).**
6. Branch protection on `main` with required reviews; OpenSSF Scorecard. → verify: a direct push to `main` is refused.

## K2. Specification v0.1

**Repo:** Kit + Prototype · **Effort:** about 1 week

1. `spec/HGK-Core.md`: CORE-1 to CORE-19 and the gated response, with the medium security findings SA-8 to SA-15 folded in, in RFC 2119 language. → verify: each requirement has a rationale, a source (prototype control or security-review finding) and a planned test. **Done (2026-11-28, PR #5).**
2. `spec/HGK-Approver.md`: APR-1 to APR-11; WebAuthn profile complete; OIDC step-up and CIBA marked **Draft**. → verify: the WebAuthn profile matches what the prototype does, and each gap against APR-9 to APR-11 is logged for K4. **Done (2026-11-29); gaps logged in decisions.md.**
3. `spec/HGK-Policy.md` with POL-1, POL-2 and the AuthZEN mapping; `spec/HGK-Actor.md`, `spec/HGK-Audit.md`, `spec/HGK-Rollout.md`. → verify: owner review. **Done (2026-11-29).**
4. `schemas/`: JSON Schemas for the gated response, `denied`, `rate_limited`, `ticket_invalid`, policy and audit record; OpenAPI 3.1 for the status endpoint, approval endpoints and gated-action responses. → verify: schemas validate the prototype's real responses (captured in its test environment, not committed if they carry run data). **Done (2026-11-29): schemas, OpenAPI and a schema check in CI; the prototype's live responses are checked in K4.**
5. `spec/index.md`: requirement ID index tracing each ID to a prototype control or security-review finding, to its conformance tests and, where one applies, to a `broken-service` fault switch (format in [design.md](design.md) section 4). → verify: no ID without a source and a test. **Done (2026-11-29): all 41 IDs traced.**
6. Run the prototype's `canonicalJson` against the RFC 8785 test vectors; log each difference as a decision. A fix in the prototype gets its own pull request and test. → verify: the check passes, or every difference is decided. **Done (2026-11-29): 30 of 34 match; both differences decided (fix in the prototype).**
7. Confirm the retry header name (`HITL-Ticket`, with `X-HITL-Ticket` accepted). → verify: decision logged. **Done (2026-11-29).**

## K3. Conformance suite v0.1

**Repo:** Kit · **Effort:** 1½-2 weeks

1. Runner (TypeScript + Playwright) and the `hgk.config.yaml` format with a JSON Schema and a sample config. → verify: an invalid config fails with a clear message. **Done (2026-11-30): config in K3-a; the runner, level reporting and the `run` command in K3-c.**
2. Approver drivers: `webauthn-virtual` and `manual`; `oidc-mock` as a stretch, with throwaway keys generated at start-up. → verify: each driver approves a ticket on `broken-service` with no faults switched on. **`webauthn-virtual` and `manual` done (2026-11-30, K3-c); `oidc-mock` not started.**
3. Test catalogue (about 30 tests) in the groups in [architecture.md](architecture.md) section 8, each tagged with requirement IDs. → verify: every Level 1 and Level 2 requirement has at least one test. Includes the RFC 8693 rules (ACT-4, APR-12, CORE-10's actor binding): `broken-service` gets a token-exchange endpoint and their fault switches (decision 2026-11-30). **Done (2026-12-02, K3-d1 to K3-d3): 75 tests, covering every Level 1 and Level 2 requirement (K3-d1: 32 for the gate, tickets, responses, policy and ACT-1; K3-d2: 22 for the approver; K3-d3: 21 for Level 2). All 57 `broken-service` fault switches are caught. APR-8 (attestation, a MAY) has no test yet.** **APR-8 made a Level 2 requirement for critical actions (owner decision 2026-12-03): `approver.attestation` (76 tests) and the `accept_unattested` switch (58, all caught).**
4. Production guard: refuse a base URL marked as production without an explicit override. → verify: unit test. **Done (2026-11-30, K3-a).**
5. Reporters: JUnit XML, JSON, self-contained HTML (from the signed-off mockup); `--require-level` exit code. → verify: report renders for pass, fail, skip and could-not-start runs. **Reports done (2026-12-11, K3-e1): `run --report-dir` writes HTML, JSON and JUnit XML, with the CORE-19 warning; `--require-level` was already in K3-c. Request and response evidence with redaction follows in K3-e2 (owner decision 2026-12-11).** **Evidence done (2026-12-11, K3-e2).**
6. `examples/broken-service` with one switch per fault (allow reuse, skip the payload check, skip the state check, accept any account's approval, build URLs from the request, no expiry, no rate limit, observe with no end time…). Alongside it, the **test-mode hooks contract** (requests, responses, and how hooks stay off in production, including the failure-injection hooks for CORE-3, POL-2 and AUD-5) in `schemas/openapi.yaml`, with `broken-service` as the reference implementation adopters can copy (decision 2026-11-30). → verify: **every switch makes its matching test fail**; with no switches the service passes Level 2. **Built (2026-11-30, K3-b1 to K3-b3): all 53 switches, each with a service-level test; the "every switch makes its matching conformance test fail" check follows with the test catalogue (K3-d) and CI (K3-f).**
7. Dockerfile and image. → verify: the suite runs from the image with only a config file mounted. **Done (2026-12-11, K3-f): `conformance/Dockerfile`; the image reaches Level 2 against `broken-service` with only the config, its environment variables and a reports folder mounted. Built in CI, not pushed: publishing is K6.**
8. CI: conformance self-test against `broken-service` on every pull request. → verify: CI fails if any fault goes undetected. **Done (2026-12-11, K3-f): the integration tests (in the Conformance suite job since K3-d) fail if any of the 58 fault switches goes undetected; the new Suite image job runs the image against `broken-service` with no faults (Level 2) and with one (not Level 2).**

## K4. Validate against the prototype

**Repo:** Prototype + Kit · **Effort:** 2-3 days

1. Prototype: add `hgk.config.yaml` and test-mode hooks (an enrolment code for a test passkey, a short ticket lifetime, an audit export, a policy export, a notification log), each off in production. → verify: prototype's own test suite still passes; hooks refuse to start in production.
2. Run the suite against the prototype; fix differences on whichever side is wrong, starting with the gaps and resolutions logged in [decisions.md](decisions.md) on 2026-11-29. → verify: **the prototype passes Level 2**; each difference logged as a decision.
3. Add the prototype as a CI target. → verify: a scheduled or manual CI job runs the suite against it.

## K5. Implementation guide v0.1

**Repo:** Kit · **Effort:** 1-2 weeks

Chapters in `guide/`:

1. Overview, with a 2-minute version for decision-makers.
2. Threat model: manipulated, over-reaching and covert agents; stolen sessions and tokens; same-browser approval (H2, H3); approval fatigue (H4); enrolment takeover (H1); misconfiguration (H6). Each mapped to requirements and residual risk.
3. Choosing what to gate, with a decision worksheet, and why detection must not be the gate.
4. Integration patterns for Java/Spring, .NET, Python/Django and Node/Express; the action registry; storage needs; the approval page; agent-facing responses.
5. Approvers: WebAuthn with enrolment codes, OIDC step-up, CIBA; choosing between them; accessibility and recovery.
6. Rollout: observe with an end time, tune, freeze, enforce; telling users.
7. Testing: running the suite; the live-agent playbook and results template; reading results honestly.
8. Operations: audit records, alerts, incidents (approval storms, suspected handover), data protection.
9. Known limitations and roadmap: H2-H5, G6-G9, payments.
10. Appendices: requirement checklist, glossary, the prototype's evidence summary.

→ verify: read-through by the owner and one outside developer (O5); requirement checklist complete; no live run IDs or raw results in the text.

## K6. Release v0.1

**Repo:** Kit · **Effort:** 1-2 days

1. Changelog and release notes, including known limitations. → verify: owner review.
2. Signed tag; signed suite image; CycloneDX SBOM attached. → verify: signature and SBOM verify from a clean machine.
3. Publish the release. → verify: **owner approves** the release; it is never automatic on merge.

## v0.2. Reference SDK

**Repo:** Kit + Prototype · **Effort:** 3-4 weeks

1. Extract `@hgk/core` (policy, classifier framework, hash with JCS tested against RFC 8785 vectors, ticket state machine, guard, responses), with policy and classifier configuration injected rather than read from files. → verify: unit tests ported; no Next.js or Drizzle imports in core.
2. `@hgk/webauthn`, `@hgk/postgres` (with migrations), `@hgk/express`, `@hgk/next`. → verify: each package's tests pass.
3. `@hgk/oidc` validated with two identity providers (O6), including the HGK `authorization_details` type (RFC 9396) where the provider supports it. → verify: suite passes using each provider; profile moves from Draft to Stable, or the failure is logged.
4. `examples/express-minimal`. → verify: passes Level 2.
5. Move the prototype onto the SDK. → verify: the prototype passes Level 2, and all its existing unit and end-to-end tests still pass.
6. npm publishing with provenance, from CI only, human-gated. → verify: provenance verifies on the registry.

Every dependency is checked on the registry (age, downloads, maintainer) before it is added.

## v0.3. Profiles

**Repo:** Kit + Prototype · **Effort:** 3-4 weeks

1. CIBA with RAR approver profile (closes G3, a real phone channel), using the HGK `authorization_details` type. → verify: suite passes with a CIBA-capable identity provider.
2. MCP profile tests (Level 3). → verify: the prototype passes Level 3.
3. Web Bot Auth strict (replay protection, path binding) and Content-Digest (G7). → verify: tests for replay and path tampering.
4. Explore the gateway pattern for older systems. → verify: a decision logged with findings.

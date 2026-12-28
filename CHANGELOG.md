# Changelog

All notable changes to the HITL Gate Kit are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- Planning documents: PRD, architecture, design, implementation plan and decisions log.
- Repository files: security policy, contributing guide, code owners, issue and pull request templates.
- CI: Markdown lint, secret scan, dependency review and CodeQL analysis of workflows, with all actions pinned to commit SHAs.
- Mockups of the conformance report and the reference approval page (`docs/mockups/`).
- Specification: HGK-Core (CORE-1 to CORE-19, the gated response, hash computation), HGK-Approver (APR-1 to APR-11, WebAuthn profile), HGK-Policy (POL-1, POL-2, policy format, AuthZEN mapping), HGK-Actor (ACT-1 to ACT-3), HGK-Audit (AUD-1 to AUD-6), HGK-Rollout (informative) and the requirement index (`spec/`).
- Schemas: JSON Schemas and an OpenAPI 3.1 description (`schemas/`), with a schema check in CI.
- Conformance suite foundations: the `hgk.config.yaml` format and checks, the production guard and a `check-config` command (`conformance/`), with format, lint, typecheck and unit tests in CI.
- `examples/broken-service`, part 1: a small HGK gate with 25 of its 53 fault switches, and the test-mode hooks contract (`schemas/openapi.yaml`).
- `examples/broken-service`, part 2: the approval page, passkey approval and enrolment, and gated credential management (44 of 53 fault switches).
- `examples/broken-service`, part 3: actor evidence, observe mode, a policy-engine stub and bearer tokens; all 53 fault switches built.
- Conformance suite: the test runner, the `webauthn-virtual` and `manual` approver drivers, the first tests, and a reset hook for repeatable runs.
- Specification: delegated tokens (RFC 8693: ACT-4, APR-12, CORE-10's actor binding) and an HGK `authorization_details` type (RFC 9396) for identity-provider approver profiles.
- Conformance suite: the Level 1 tests for the gate, tickets, responses, policy and actor class (32 tests), checked against every matching `broken-service` fault switch; RFC 8693 token exchange in `broken-service`.
- Conformance suite: the approver tests (22 tests: APR-1 to APR-5, APR-9 to APR-12, CORE-8), run in a real browser on the approval page's origin; `broken-service` gains the `token_can_approve` switch (APR-12).
- Conformance suite: the Level 2 tests (21 tests: rate limits, superseding, failed attempts, observe mode, cross-device approval, approval fatigue, actor evidence, RFC 8693 delegated tokens, audit), and a not-applicable result for features a service doesn't offer; `broken-service` gains the `ignore_act_claim` and `trust_unvalidated_act` switches (ACT-4), all 57 built and caught. Specification: the audit chain's hash is defined (AUD-4).
- Specification: APR-8 is now a Level 2 requirement: critical actions are approved only with a passkey whose attestation verifies against the service's declared trust anchors, with an accessible fallback and test anchors trusted only in test mode. Conformance suite: the `approver.attestation` test (76 in all), which registers forged passkeys (no attestation, self-attestation, an untrusted root) from a software authenticator; the suite's attestation key (`conformance/fixtures/test-attestation-key.pem`). `broken-service` requests and checks attestation, and gains the `accept_unattested` switch (58).
- Specification and schema: `gate.attestation_trust_anchors` in the policy (HGK-Policy 1.1, `policy.schema.json`), where a service declares the authenticator models trusted to approve critical actions (APR-8 item 2), with a valid and an invalid example.
- Conformance suite: reports. `run --report-dir <dir>` writes a self-contained HTML report (from the signed-off mockup), a JSON report and JUnit XML, also for a run that couldn't start; the report warns when the policy allows more than 5 failed approval attempts (CORE-19).
- Conformance suite: report evidence. Each test records the HTTP requests and responses it makes, with credentials, cookies, tickets in headers, codes, tokens and WebAuthn responses redacted; hidden text-direction characters are shown as code points.
- Conformance suite: the Docker image (`conformance/Dockerfile`; to be published as `ghcr.io/wilsonwordsofwisdom/hgk-conformance`), run with only a config file mounted; `--config` defaults to `HGK_CONFIG`; a config for `broken-service` and `scripts/image-self-test.sh`. CI: a Suite image job builds the image and runs it against `broken-service` on every pull request; Dependabot updates the base image.
- Release numbering: the planned releases v0.1, v0.2 and v0.3 are now v1.0, v2.0 and v3.0, and the draft version string is `1.0.0-draft` (see `docs/decisions.md`, 2026-12-28).
- Implementation guide (`guide/`): ten chapters (overview, threat model, choosing what to gate, integration patterns, approvers, rollout, testing, operations, known limitations and roadmap, appendices with a requirement checklist and glossary), and two templates (`guide/templates/`: a gating worksheet and live agent results).

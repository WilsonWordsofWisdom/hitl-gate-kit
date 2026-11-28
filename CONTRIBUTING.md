# Contributing

Thank you for helping. Start with [docs/PRD.md](docs/PRD.md) for what the kit is, and [docs/architecture.md](docs/architecture.md) for the requirements and design. Key decisions are in [docs/decisions.md](docs/decisions.md).

## This repository is public

Everything pushed is published at once. Never commit:

- secrets, tokens or keys (use `.env.example` with placeholders);
- live test data, conformance results or reports;
- personal data, or unreviewed research notes.

CI runs a secret scan on every pull request. If a secret is committed anyway, it must be **rotated**, not only removed from history.

## Making a change

1. Open an issue first for anything beyond a small fix, especially changes to the specification.
2. Branch from `main` (`feature/…`, `fix/…`, `docs/…`) and open a pull request.
3. Fill in the pull request template.

### Rules

- **Requirement IDs:** a change to normative behaviour names the requirement IDs it affects (CORE-*, POL-*, APR-*) and updates the requirement index (`spec/index.md`), the conformance tests and the `broken-service` fault switches to match.
- **Tests:** never delete or weaken a test to make CI pass. Changes to security-critical tests need the maintainer's review.
- **Dependencies:** check every new dependency on its registry (age, downloads, maintainer) before adding it, and say why it earns its place.
- **CI and build files** (`.github/`, Dockerfiles, package manifests) are security-critical; they always need the maintainer's explicit review.
- **GitHub Actions** are pinned to a full commit SHA, with the version in a comment.
- **Writing:** plain English, British spelling, short sentences; see [docs/design.md](docs/design.md) section 4.

## Licence

The project is licensed under the [MIT licence](LICENSE), covering code, specification and guide text. By contributing, you agree that your contribution is licensed the same way.

## Security issues

Don't report vulnerabilities in public. See [SECURITY.md](SECURITY.md).

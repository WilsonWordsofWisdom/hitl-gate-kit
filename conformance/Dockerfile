# The conformance suite as a container image (implementation plan K3 step 7).
# Security-critical file: changes need the maintainer's review (CODEOWNERS).
# Build from the repository root:  docker build -f conformance/Dockerfile -t hgk-conformance .
# Run with only a config file mounted (and the environment variables it names):
#   docker run --rm --network host -v "$PWD/hgk.config.yaml:/config/hgk.config.yaml:ro" \
#     --env-file hgk.env ghcr.io/wilsonwordsofwisdom/hgk-conformance:<version> run --require-level 1

# Node 26 (the version in .nvmrc), pinned by digest; Dependabot proposes updates.
FROM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f

LABEL org.opencontainers.image.title="hgk-conformance" \
      org.opencontainers.image.description="HITL Gate Kit conformance suite: black-box tests that a service's gate holds" \
      org.opencontainers.image.source="https://github.com/WilsonWordsofWisdom/hitl-gate-kit" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    HGK_CONFIG=/config/hgk.config.yaml \
    HGK_IMAGE=ghcr.io/wilsonwordsofwisdom/hgk-conformance

WORKDIR /app
# The workspace manifests and lockfile only, so the install layer is cached.
COPY package.json package-lock.json .npmrc .nvmrc ./
COPY conformance/package.json conformance/
COPY examples/broken-service/package.json examples/broken-service/
# The suite's runtime dependencies from the lockfile (install scripts off in .npmrc), then
# Playwright's pinned headless Chromium and the system libraries it needs.
RUN npm ci --omit=dev --workspace conformance \
 && npx --workspace conformance playwright install --with-deps --only-shell chromium \
 && npm cache clean --force \
 && rm -rf /var/lib/apt/lists/*

# The suite reads the JSON Schemas at run time.
COPY schemas schemas
COPY conformance/src conformance/src

WORKDIR /app/conformance
# Not root. Reports go wherever --report-dir points, for example a mounted /reports.
USER node
ENTRYPOINT ["node", "src/cli.ts"]
CMD ["--help"]

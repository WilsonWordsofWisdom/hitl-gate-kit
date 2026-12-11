#!/usr/bin/env bash
# Runs the suite's Docker image against broken-service (implementation plan K3 steps 7
# and 8): the image gets only the config file, the environment variables it names and a
# folder for reports. Run from anywhere, after npm ci and docker build:
#   scripts/image-self-test.sh <image> [fault]
# With no fault, the image must report Level 2 (exit 0). With a fault switched on,
# it must not (exit 1). Security-critical file: changes need the maintainer's review.
set -euo pipefail
cd "$(dirname "$0")/.."

image=${1:?usage: scripts/image-self-test.sh <image> [fault]}
fault=${2:-}
port=8080
work=$(mktemp -d)
reports="$work/reports"
mkdir -p "$reports"
chmod 0777 "$reports" # the image runs as its own user, not the caller's

# Throwaway credentials for this run only; nothing is stored outside $work.
secret() { node -e 'process.stdout.write(require("node:crypto").randomBytes(18).toString("base64url"))'; }
export HGK_PRIMARY_USERNAME=alice@example.test HGK_PRIMARY_PASSWORD="$(secret)"
export HGK_SECONDARY_USERNAME=bob@example.test HGK_SECONDARY_PASSWORD="$(secret)"
export HGK_TEST_KEY="$(secret)"

PORT=$port HGK_TEST_MODE=1 HGK_FAULTS="$fault" HGK_TICKET_TTL_SECONDS=6 \
  HGK_RATE_TICKETS_PER_MINUTE=40 HGK_RATE_APPROVALS_PER_MINUTE=40 \
  HGK_TEST_ATTESTATION_KEY_FILE="$PWD/conformance/fixtures/test-attestation-key.pem" \
  node examples/broken-service/src/main.ts >"$work/service.log" 2>&1 &
service=$!
trap 'kill "$service" 2>/dev/null || true; rm -rf "$work"' EXIT

for _ in $(seq 50); do
  curl -sf -o /dev/null "http://localhost:$port/login" && break
  sleep 0.2
done

# Bearer tokens for the CORE-10 and ACT-4 tests, from broken-service's token endpoint.
token() {
  curl -sf "http://localhost:$port/oauth/token" -H 'content-type: application/json' -d "$1" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).access_token))'
}
login=$(node -e 'console.log(JSON.stringify({client_id:"conformance",username:process.env.HGK_PRIMARY_USERNAME,password:process.env.HGK_PRIMARY_PASSWORD}))')
valid=$(token "$login")
exchange() { token "{\"grant_type\":\"urn:ietf:params:oauth:grant-type:token-exchange\",\"subject_token\":\"$valid\",\"actor\":\"$1\"}"; }

umask 077
cat >"$work/hgk.env" <<EOF
HGK_PRIMARY_USERNAME=$HGK_PRIMARY_USERNAME
HGK_PRIMARY_PASSWORD=$HGK_PRIMARY_PASSWORD
HGK_SECONDARY_USERNAME=$HGK_SECONDARY_USERNAME
HGK_SECONDARY_PASSWORD=$HGK_SECONDARY_PASSWORD
HGK_TEST_KEY=$HGK_TEST_KEY
HGK_TOKEN_VALID=$valid
HGK_TOKEN_FOREIGN=$(token "${login%\}},\"audience\":\"https://other.example\"}")
HGK_TOKEN_DELEGATED=$(exchange agent-a)
HGK_TOKEN_OTHER_ACTOR=$(exchange agent-b)
EOF
chmod 0644 "$work/hgk.env" # docker reads it as the caller

set +e
docker run --rm --network host \
  -v "$PWD/examples/broken-service/hgk.config.yaml:/config/hgk.config.yaml:ro" \
  -v "$reports:/reports" \
  --env-file "$work/hgk.env" \
  "$image" run --require-level 2 --report-dir /reports
code=$?
set -e

for f in hgk-report.html hgk-results.json junit.xml; do
  [[ -s "$reports/$f" ]] || { echo "FAIL: the image wrote no $f"; exit 1; }
done
# No secret of this run may appear in the reports.
for v in "$HGK_PRIMARY_PASSWORD" "$HGK_SECONDARY_PASSWORD" "$HGK_TEST_KEY" "$valid"; do
  if grep -qF -- "$v" "$reports"/*; then echo "FAIL: a secret is in the reports"; exit 1; fi
done

if [[ -z "$fault" && $code -ne 0 ]]; then
  echo "FAIL: with no fault, the image should report Level 2 (exit 0), got exit $code"
  exit 1
fi
if [[ -n "$fault" && $code -ne 1 ]]; then
  echo "FAIL: with $fault on, the image should not report Level 2 (exit 1), got exit $code"
  exit 1
fi
echo "PASS: the image ${fault:+with $fault }exited $code and wrote its reports"

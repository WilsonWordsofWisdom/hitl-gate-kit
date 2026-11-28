#!/usr/bin/env bash
# Checks the HGK schemas (implementation plan K2 step 4). Run from anywhere:
#   scripts/check-schemas.sh
# Needs check-jsonschema on PATH (CI installs a pinned, hashed copy:
# .github/requirements/schema-check.txt).
set -euo pipefail
cd "$(dirname "$0")/.."

fail=0

# Prints the result of validating one instance: "pass", "fail" (validation
# errors only) or "error" (the file or a schema couldn't be loaded or parsed).
result() {
  { check-jsonschema --output-format json --schemafile "$1" "$2" 2>/dev/null || true; } |
    python3 -I -c '
import json, sys
try:
    r = json.load(sys.stdin)
except ValueError:
    print("error"); sys.exit()
if r.get("parse_errors"):
    print("error")
elif r.get("errors"):
    print("fail")
else:
    print("pass")
'
}

echo "1. Every schema is valid JSON Schema 2020-12"
check-jsonschema --check-metaschema schemas/*.schema.json || fail=1

echo "2. Examples: valid-* must pass, invalid-* must fail validation"
for dir in schemas/examples/*/; do
  name=$(basename "$dir")
  schema="schemas/$name.schema.json"
  [ -f "$schema" ] || { echo "  no schema for $dir"; fail=1; continue; }
  ls "$dir"valid-* >/dev/null 2>&1 || { echo "  FAIL  $dir has no valid-* example"; fail=1; }
  for f in "$dir"valid-*; do
    [ -e "$f" ] || continue
    r=$(result "$schema" "$f")
    if [ "$r" = pass ]; then echo "  ok    $f"; else echo "  FAIL  $f should pass ($r)"; fail=1; fi
  done
  for f in "$dir"invalid-*; do
    [ -e "$f" ] || continue
    r=$(result "$schema" "$f")
    if [ "$r" = fail ]; then echo "  ok    $f rejected"; else echo "  FAIL  $f should be rejected ($r)"; fail=1; fi
  done
done

echo "3. The OpenAPI description against the OpenAPI 3.1 schema"
check-jsonschema --schemafile schemas/vendor/oas-3.1-schema-2022-10-07.json schemas/openapi.yaml || fail=1

echo "4. The vendored OpenAPI schema is unchanged"
python3 -I -c '
import hashlib, sys
expected = "da01ba28852cac0de53893797cb8d1942bc3b05084f526dcc216717dec314ed0"
actual = hashlib.sha256(open("schemas/vendor/oas-3.1-schema-2022-10-07.json", "rb").read()).hexdigest()
print("  ok" if actual == expected else "  FAIL  hash " + actual)
sys.exit(actual != expected)
' || fail=1

exit $fail

# HGK schemas

**Status:** Draft · **Version:** 0.1.0-draft

Machine-readable contracts for the [HGK specification](../spec/index.md): JSON Schemas (draft 2020-12) and an OpenAPI 3.1 description.

| File | What it describes | Specification |
|---|---|---|
| `gated-response.schema.json` | The gated response (`requires_human_approval`) | HGK-Core 5.1, CORE-12 |
| `denied.schema.json` | `denied` (403) | HGK-Core 5.2 |
| `rate-limited.schema.json` | `rate_limited` (429, with `Retry-After`) | HGK-Core 5.2, CORE-15, APR-7 |
| `ticket-invalid.schema.json` | `ticket_invalid` (409; 404 for `not_found`) | HGK-Core 5.2 |
| `ticket-status.schema.json` | The ticket status endpoint; no extra fields, so the approval summary can't leak (CORE-14) | HGK-Core 5.3 |
| `policy.schema.json` | The policy file, including POL-1's class strictness and reserved actions | HGK-Policy 1, POL-1 |
| `hgk-authorization-details.schema.json` | The RFC 9396 `authorization_details` an identity-provider approver profile sends for one ticket | HGK-Approver 7 |
| `audit-record.schema.json` | One audit record, with its event types | HGK-Audit 1, AUD-1 to AUD-3 |
| `common.schema.json` | Shared definitions (ticket ID, reasons, confirmation code) | – |
| `openapi.yaml` | Gated action responses, ticket status, approval endpoints (paths are illustrative) | HGK-Core 5, HGK-Approver 4 |

## Checking them

```sh
scripts/check-schemas.sh
```

It checks that:

1. every schema is valid JSON Schema 2020-12;
2. every `examples/<schema>/valid-*` file passes and every `invalid-*` file fails validation (a file that can't be parsed counts as a failure of the check, not as a rejection);
3. `openapi.yaml` is valid against the OpenAPI 3.1 schema;
4. the vendored OpenAPI schema is unchanged.

It needs [check-jsonschema](https://github.com/python-jsonschema/check-jsonschema). CI installs a pinned copy with hashes from `.github/requirements/schema-check.txt`.

## Examples

`examples/` holds one folder per schema. Valid examples follow the specification; some invalid examples are the shapes a real service returned before it conformed (for example, a status endpoint that returns the approval summary), so the schemas are shown to catch them.

## Vendored file

`vendor/oas-3.1-schema-2022-10-07.json` is the official OpenAPI 3.1 schema from `https://spec.openapis.org/oas/3.1/schema/2022-10-07`, SHA-256 `da01ba28852cac0de53893797cb8d1942bc3b05084f526dcc216717dec314ed0`. It is kept in the repository so the check needs no network access, and the check fails if it changes.

## Not yet settled

- **`$id`:** the schemas refer to each other by relative file name and have no `$id` yet. Stable `$id` URLs are added when v0.1 is released (K6).

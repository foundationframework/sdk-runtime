# Changelog

<!-- GENERATED FILE — DO NOT EDIT. Run `node tooling/sdk/changelog.mjs`. -->

Generated from [`tooling/sdk/releases.v1.json`](../../tooling/sdk/releases.v1.json). The
versioning rules it is checked against are in [SEMVER.md](SEMVER.md).

`@ottili/platform-sdk`, `@ottili/sdk-runtime` and `ottili-platform-sdk` are released as one
version group and therefore share these entries.

## 3.0.0-alpha.1 — 2026-11-15

**BREAKING**

Major contract release for accepted breaking schema changes, including the declared entitlements break. The compatibility baseline and compatibility gate govern the transition; the regenerated SDK surface contains 630 gateway operations.

- **changed** — BREAKING: advance the generated contract major from 2.0.0-alpha.1 to 3.0.0-alpha.1 for the accepted breaking schema changes documented in the promoted compatibility baseline (including contract://platform/entitlements/v2). The freeze recorded 62 accepted schema breaks and zero blocking problems.
- **added** — Regenerated the TypeScript and Python Flow lifecycle and complete gateway clients from ALL_ROUTES, covering 630 operations.
- **fixed** — Align the Python SDK, Python runtime and Python contracts-core distributions with the same 3.0.0-alpha.1 contract version and exact companion dependency pins.

Versioned SDK surface: 630 operation(s). Bump: `major`. Contract version sent on the wire: `3.0.0-alpha.1`.

## 2.0.0-alpha.1 — 2026-10-01

First published SDK surface: one typed method per ALL_ROUTES operation in TypeScript and Python, over a shared endpoint-free transport.

- **added** — Generated TypeScript and Python clients covering every gateway operation, with typed request and response schemas.
- **added** — Problem-style errors: every refusal is thrown as PlatformProblem, and a malformed 2xx as ContractViolation.
- **added** — Client-side egress validation against each operation's published request schema, so an invalid body never leaves the process.
- **added** — Idempotency keys, generated once per logical attempt and reused across transport retries.
- **added** — Retry with exponential backoff and jitter, restricted to operations whose declared retry safety permits it.
- **added** — 48 operations added since the first count of 249, by the lanes that landed after 2026-09-30. The freeze publishes this surface as 2.0.0-alpha.3.

Versioned SDK surface: 297 operation(s). Bump: `minor`. Contract version sent on the wire: `2.0.0-alpha.1`.

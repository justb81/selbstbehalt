<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Security Policy

selbstbehalt handles sensitive personal and health-related data (Art. 9 DSGVO).
We take security and privacy seriously and appreciate responsible disclosure.

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues,
discussions, or pull requests.**

Instead, report privately via GitHub's
[private vulnerability reporting](https://github.com/justb81/selbstbehalt/security/advisories/new)
("Report a vulnerability" under the repository's **Security** tab). If that is
unavailable to you, contact the maintainer [@justb81](https://github.com/justb81)
privately to arrange a disclosure channel.

Please include:

- A description of the vulnerability and its impact.
- Steps to reproduce, or a proof of concept.
- Affected version / commit and deployment setup, if relevant.
- **Do not include real invoice images, health data, or other sensitive
  personal information** in your report — use synthetic data to demonstrate.

## What to expect

- We aim to acknowledge a report within a few days.
- We'll keep you informed about the fix and coordinate a disclosure timeline.
- With your consent, we're happy to credit you once the issue is resolved.

## Automated security tooling

- **CodeQL** static analysis for JavaScript/TypeScript, `security-and-quality`
  query suite ([`codeql.yml`](.github/workflows/codeql.yml)) — on pushes to `main`
  and pull requests (docs-only changes are skipped) and weekly. Findings appear
  under **Security → Code scanning**.
- **[`security.yml`](.github/workflows/security.yml)**, one job, on changes to
  manifests, lockfile or the license script, and weekly:
  - `pnpm audit --prod --audit-level high` fails on any high/critical advisory in
    a production dependency.
  - [`scripts/check-licenses.mjs`](scripts/check-licenses.mjs) enforces an
    OSI-compatible license allowlist over production dependencies
    (`pnpm licenses:check`, [`docs/architecture.md`](docs/architecture.md) §11).
  - A [CycloneDX](https://cyclonedx.org/) SBOM is uploaded as the
    `sbom-cyclonedx` artifact.
- **Dependabot** ([`dependabot.yml`](.github/dependabot.yml)) — grouped,
  [cooldown-gated](README.md#dependency-hygiene-supply-chain-cooldown) updates for
  npm packages, GitHub Actions and container base images (tags only — image
  contents are not scanned).
- **Workflow hardening** — every action is pinned to a full commit SHA with the
  version as a trailing comment (Dependabot keeps the pins current), so a
  re-pointed upstream tag cannot inject code; every workflow declares a minimal
  `permissions:` block.

**Secret scanning** and **push protection** are expected to be enabled for the
repository (**Settings → Code security**) so that credentials cannot be committed
or pushed.

## Hardening checklist

Before exposing an instance beyond your own machine, work through
[`docs/hardening.md`](docs/hardening.md) for the details behind each item:

- [ ] **HTTPS reverse proxy with HTTP Basic Auth** in front of the app, never
      plain HTTP — see
      [Reverse proxy](docs/hardening.md#reverse-proxy-https--http-basic-auth).
- [ ] **CSP/security headers are intact.** Nothing to do unless you modified
      [them](docs/hardening.md#content-security-policy--security-headers); then
      rerun `pnpm --filter @selbstbehalt/frontend test:e2e` (covers
      `e2e/csp.spec.ts`) and check the browser console for
      `securitypolicyviolation` messages.
- [ ] **`PKV_API_KEY`** and **`CORS_ORIGINS`** are set if — and only if — the
      backend is reachable on its own origin, see
      [External access](docs/hardening.md#external-access-x-api-key-vpn--tailscale).
- [ ] **`MCP_ENABLED`** stays off unless an agent needs it. With it on, use a
      random `MCP_API_KEY`; if `/api/mcp` is exempted from Basic Auth, that key
      is the only protection. See
      [`docs/self-hosting.md`](docs/self-hosting.md#mcp-server).
- [ ] **Backups are encrypted at rest** if stored off-host (`/api/export/db`
      output, or the host's `./data/db` volume) — the database itself is
      unencrypted SQLite; protect exported copies with disk/volume encryption
      or an encrypted backup destination.
- [ ] **Secret scanning and push protection** are enabled on the repository
      (**Settings → Code security**).

## Scope

This is a self-hostable application. The most security-relevant areas are:

- The backend REST API and its authentication (reverse-proxy Basic Auth /
  optional `X-API-Key`).
- The client-side OCR pipeline and the boundary that keeps invoice images on the
  device (no images may be sent to the backend).
- Database export/import (`/api/export/db`, `/api/import/db`).

Issues that depend on a misconfigured reverse proxy or an attacker who already
has full control of the host are generally out of scope, but feel free to report
if you're unsure.

The threat model, the data-flow audit behind the "images stay on the device"
and "no third-party runtime dependencies" guarantees, and the DSGVO Art.-9
processing overview are documented in
[`docs/privacy-threat-model.md`](docs/privacy-threat-model.md).

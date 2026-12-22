<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<p align="center">
  <img src="assets/selbstbehalt-logo.svg" alt="selbstbehalt logo" width="120" />
</p>

<h1 align="center">selbstbehalt</h1>

<p align="center">
  Self-hostable, privacy-first manager for German private health insurance (PKV).
</p>

<p align="center">
  <img src="assets/selbstbehalt-hero.png" alt="selbstbehalt" width="640" />
</p>

<p align="center">
  <a href="https://github.com/justb81/selbstbehalt/actions/workflows/ci.yml"><img src="https://github.com/justb81/selbstbehalt/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/justb81/selbstbehalt/actions/workflows/codeql.yml"><img src="https://github.com/justb81/selbstbehalt/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
  <a href="https://github.com/justb81/selbstbehalt/actions/workflows/security.yml"><img src="https://github.com/justb81/selbstbehalt/actions/workflows/security.yml/badge.svg" alt="Security" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <a href="https://justb81.github.io/selbstbehalt/"><img src="https://img.shields.io/badge/demo-GO%C3%84--W%C3%A4chter-2563eb" alt="Live demo: GOÄ-Wächter" /></a>
</p>

---

> **Status:** Actively developed and self-hostable today — the frontend, backend and
> on-device invoice check are in place and published as versioned container images on
> GHCR (see [Running with Docker](#running-with-docker-self-hosting)), with a
> [live demo](#live-demo) of the invoice check. Open work is tracked in the
> [issues](https://github.com/justb81/selbstbehalt/issues) and in
> [`docs/roadmap.md`](docs/roadmap.md). The complete technical and functional
> specification lives in [`docs/architecture.md`](docs/architecture.md) (German) and is the single
> source of truth.

## What it does

Privately insured people in Germany juggle several administrative tasks for which no complete, privacy-compliant, self-hostable tool exists. **selbstbehalt** ("deductible") covers three of them:

- **Manage contracts** — keep multiple PKV contracts (full coverage, supplementary tariffs, Beihilfe) in one place.
- **Capture & check invoices** — scan doctor invoices, parse the line items against the GOÄ/GOZ/GOT fee schedules, and flag every rule violation those fee schedules define: Steigerungsfaktor (multiplier) limits (§5 GOÄ), amounts that don't match the fee, excluded/duplicate code combinations, missing base services, Höchstwert amount caps, frequency limits, and more. The printed invoice total is compared with the line items, so a line the scan missed doesn't go unnoticed.
- **Günstigerprüfung** — decide, per insured person and benefit year, whether to **submit that year's invoices to the insurer** or **self-pay** to preserve your Beitragsrückerstattung (BRE, premium refund) — comparing the net reimbursement against the present value of the refund you'd forfeit by breaking your claim-free streak.

## Live demo

**[GOÄ-Wächter](https://justb81.github.io/selbstbehalt/)** is a free, standalone
demo of the invoice-check engine above: scan or upload a doctor's invoice and
get the full GOÄ/GOZ rule check — §5 Steigerungsfaktor limits, excluded code
combinations, Höchstwerte, frequency limits, and more — right in your browser,
no installation, no account, no backend. It's a fully static, 100&nbsp;%
offline-capable PWA; the invoice image never leaves your device (see
[Design principles](#design-principles)).

## Screenshots

Everything shown below runs against your own self-hosted instance — no
screenshot, model, or asset is loaded from a third party at runtime (see
[Design principles](#design-principles) below).

| Heute (what to do next)                | Rechnungen (invoices)                          |
| -------------------------------------- | ---------------------------------------------- |
| ![Heute](assets/screenshots/today.png) | ![Rechnungen](assets/screenshots/invoices.png) |

| Günstigerprüfung (per-invoice verdict)                         | Verträge (contracts)                          |
| -------------------------------------------------------------- | --------------------------------------------- |
| ![Günstigerprüfung](assets/screenshots/guenstigerpruefung.png) | ![Verträge](assets/screenshots/contracts.png) |

## Design principles

- **Privacy by design** — invoice images and OCR never leave your device.
- **Offline-first** — core data is available without a server connection.
- **Minimal server** — a database and REST API, nothing else; no server-side AI.
- **DSGVO-compliant** — self-hosting means no Art. 9 health data goes to third parties.

These are binding constraints, not aspirations. They are spelled out — with what
follows from each — in [`docs/architecture.md`](docs/architecture.md) §2.2 and §8.1.

## Architecture

A pnpm monorepo with seven workspaces:

- **`apps/frontend/`** — SvelteKit (Svelte 5, TypeScript) Progressive Web App. Installable on Android/desktop, offline-capable.
- **`apps/backend/`** — Hono (TypeScript) REST API on port 8080, backed by SQLite via Drizzle ORM.
- **`apps/goae-waechter/`** — the standalone, backend-free GOÄ-Wächter demo (see [Live demo](#live-demo)).
- **`packages/medic-invoice-check/`** — the shared scan-and-check engine: on-device OCR in a Web Worker via `ppu-paddle-ocr` (PP-OCRv6 on ONNX Runtime, WebGPU + WASM fallback), and the scan/review UI.
- **`packages/ui/`** — the shadcn-svelte primitives shared by the two apps and the check engine, plus the `cn()` class helper.
- **`packages/fee-rules/`** — GOÄ/GOZ/GOT tables, invoice parser and rule
  validation, shared by the check engine and the backend.
- **`packages/shared/`** — Zod schemas, types and domain helpers used by all of the above.

Deployed via Docker Compose, intended for a home network (Proxmox LXC / NAS) with optional VPN access.

```
Browser PWA  ──(JSON metadata only, no images)──>  REST API  ──>  SQLite
   │
   └── Camera → client-side OCR → GOÄ parser → Günstigerprüfung
```

See [`docs/architecture.md`](docs/architecture.md) — the architecture documentation, structured along the twelve [arc42](https://arc42.org/) chapters — for the full data model, REST surface, OCR pipeline, and the Günstigerprüfung formula.

## Getting started (development)

Prerequisites: **Node.js 24 LTS** (see [`.nvmrc`](.nvmrc)) and **pnpm 10+**. With [Corepack](https://nodejs.org/api/corepack.html) enabled (`corepack enable`), the pinned pnpm version is used automatically.

```bash
pnpm install        # install all workspace dependencies
pnpm dev            # run frontend + backend dev servers (parallel)
pnpm build          # build every workspace package
pnpm lint           # ESLint across the whole monorepo
pnpm format         # format with Prettier (format:check to verify only)
pnpm typecheck      # type-check every workspace package
pnpm test           # run unit/component tests (test:coverage for coverage)
pnpm test:e2e       # run Playwright end-to-end tests (frontend, then GOÄ-Wächter)
```

The repository is a [pnpm workspace](https://pnpm.io/workspaces) monorepo — see
[Architecture](#architecture) for what each workspace holds:

- [`apps/frontend/`](apps/frontend/) — SvelteKit (Svelte 5, TypeScript) PWA
- [`apps/backend/`](apps/backend/) — Hono REST API + SQLite
- [`apps/goae-waechter/`](apps/goae-waechter/) — standalone GOÄ-Wächter demo PWA
- [`packages/medic-invoice-check/`](packages/medic-invoice-check/) — OCR + GOÄ/GOZ/GOT check engine
- [`packages/ui/`](packages/ui/) — shared shadcn-svelte primitives + `cn()`
- [`packages/fee-rules/`](packages/fee-rules/) — fee tables and rule validation
- [`packages/shared/`](packages/shared/) — Zod schemas, types, domain helpers

Tooling is shared from the repo root to stay DRY: a single [`tsconfig.base.json`](tsconfig.base.json) (strict mode), one flat [`eslint.config.js`](eslint.config.js), and one [`.prettierrc.json`](.prettierrc.json). Each package extends/runs these. Unit and component tests use [Vitest](https://vitest.dev/) (with `@testing-library/svelte`); E2E uses [Playwright](https://playwright.dev/). Coverage is enforced via v8 thresholds — the domain-critical helpers under `apps/frontend/src/lib/utils/` (GOÄ parser, Günstigerprüfung) carry a stricter ≥90% bar.

#### E2E profiles

`pnpm test:e2e` runs three Playwright projects side by side:

- **`chromium`** — the fast, fully mocked specs. Backend responses come from `page.route()` fixtures (`apps/frontend/e2e/fixtures.ts`), so they are deterministic and need no server.
- **`pwa`** — the checks that require a production build (service worker, manifest, CSP), served by `vite preview`.
- **`integration`** — the specs under `apps/frontend/e2e/integration/`, which run against a **real backend**. Every Playwright worker spawns its own `apps/backend` process against an in-memory SQLite with the real migrations, and the browser is pointed at it via the app's own `settings.apiUrl`. Preconditions are named seed scenarios (empty, baseline, family with two contracts, over the Selbstbehalt threshold, Staffel across two Leistungsjahre) built through the REST API, so the client↔server contract — strict Zod response schemas, derived invoice status, server-side amount roll-ups — is exercised end-to-end. See [`e2e/integration/backend.ts`](apps/frontend/e2e/integration/backend.ts).

### Git hooks

[husky](https://typicode.github.io/husky/) installs hooks on `pnpm install` (via the `prepare` script):

- **pre-commit** — runs [lint-staged](https://github.com/lint-staged/lint-staged): ESLint `--fix` + Prettier on staged files.
- **commit-msg** — runs [commitlint](https://commitlint.js.org/) against the [Conventional Commits](https://www.conventionalcommits.org/) convention (e.g. `feat:`, `fix:`, `chore:`).

### Continuous integration & branch protection

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and every pull request (docs- and asset-only changes are skipped), with a per-ref concurrency group that cancels superseded runs. It executes lint → format check → typecheck → test (with coverage) → build (matrixed over the active Node LTS), plus a separate Playwright E2E job that uploads its report on failure.

`main` should be protected so these checks are **required** before merge. In **Settings → Branches → Branch protection rules** for `main`, enable _Require status checks to pass before merging_ and select **`Lint · Typecheck · Test · Build`** and **`E2E (Playwright)`**.

### Dependency hygiene (supply-chain cooldown)

To avoid pulling in freshly published — and potentially compromised — releases, a **7-day cooldown** applies everywhere: [Dependabot](.github/dependabot.yml) (`cooldown.default-days: 7`) and pnpm itself ([`minimumReleaseAge: 10080`](pnpm-workspace.yaml) minutes). A package version must be at least 7 days old before it is adopted by an update or a manual `pnpm add`/`pnpm update`.

The cooldown is also enforced **against the committed lockfile**: pnpm 11 verifies every `pnpm-lock.yaml` entry on install, `--frozen-lockfile` included, so a lockfile carrying a too-young version fails CI with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`. Dependabot regenerates the lockfile with its own resolver, which does not apply `minimumReleaseAge`, so its PRs can drift unrelated transitive dependencies to versions the policy rejects — even when the bump itself is old enough. Every job that installs dependencies then fails at once: CI, E2E and the security job (audit, license check, SBOM). The fix is to redo that bump locally rather than to relax the policy: edit the manifest, run `pnpm install --lockfile-only` (pnpm applies the cooldown during resolution, so it cannot pick a too-young version) and check that `git diff pnpm-lock.yaml` touches only the intended package. Do not run the error message's suggested `pnpm clean --lockfile` (it churns hundreds of entries) and do not extend `minimumReleaseAgeExclude`, which is for deliberate exceptions only. A local `pnpm install --frozen-lockfile` that passes will pass in CI too, because the later CI run has the later cutoff.

### Security & supply-chain automation

CodeQL, a dependency audit, a license check, an SBOM, Dependabot and pinned
GitHub Actions guard the code and its supply chain; [`SECURITY.md`](SECURITY.md#automated-security-tooling)
describes them and how to report a vulnerability. The privacy review and threat
model are in [`docs/privacy-threat-model.md`](docs/privacy-threat-model.md).

### License headers

Apache-2.0 keeps the copyright notice _out_ of the license text — § 4(c) obliges
redistributors to preserve the notices found in the original, and the appendix of
[`LICENSE`](LICENSE) is only a template for file headers. Every first-party file
therefore states both halves itself, as adjacent [SPDX](https://spdx.dev/)
short-form lines at the top (the full license text lives in [`LICENSE`](LICENSE)):

```ts
// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
```

Use the comment syntax of the respective language (`#` for YAML/shell, `<!-- -->`
for HTML/Svelte markup, `/* */` for CSS, etc.). Where a file must open with
something else — a shebang, a `# syntax=` directive, a doctype, a
`/// <reference>` block — the header follows directly below it.

[`scripts/check-spdx-headers.mjs`](scripts/check-spdx-headers.mjs) enforces the
pair in CI ([`headers.yml`](.github/workflows/headers.yml)); run `pnpm
headers:check` locally, or `pnpm headers:check --fix` to insert what is missing.
Deliberately out of scope are vendored third-party code (see
[Third-party components](#third-party-components)) and generated artifacts
(Drizzle migrations, `CHANGELOG.md`, the lockfile), each listed with its reason
in the script's `EXCLUDES`. File types the script does not map are not checked at
all: the official fee-schedule XML under [`data/input/`](data/input/) (amtliche
Werke, § 5 UrhG) and formats that cannot carry a comment (JSON, including the
generated fee-schedule tables, and images). Claiming
copyright over any of those would be a false assertion, so full
[REUSE](https://reuse.software/) conformance — which would need a `REUSE.toml`
for the JSON and binary files — is not a goal.

## Running with Docker (self-hosting)

With Docker and the Compose v2 plugin:

```bash
cp .env.example .env          # then edit .env for your host
docker compose up -d --build
```

The containers publish no host ports and belong behind an HTTPS reverse proxy.
**[`docs/self-hosting.md`](docs/self-hosting.md)** is the full guide: pre-built
release images, the `.env` reference, reverse proxy and remote access,
backup/restore, updating and troubleshooting. For the security side see
[`docs/hardening.md`](docs/hardening.md) and the checklist in
[`SECURITY.md`](SECURITY.md#hardening-checklist).

## Releases

Versioned with [SemVer](https://semver.org/), fully automated from
[Conventional Commits](https://www.conventionalcommits.org/) via
[release-please](https://github.com/googleapis/release-please) — no manual
changelog editing or tagging. See [`docs/release.md`](docs/release.md) for how
a `vX.Y.Z` tag turns into GHCR images, a signed SBOM, and a GitHub Release.

## Contributing

Contributions — code, data, docs, or bug reports — are welcome. See
[`CONTRIBUTING.md`](CONTRIBUTING.md) for setup, conventions, and the quality bar.

Every pull request is reviewed and approved by the maintainer
([@justb81](https://github.com/justb81)) before merge. The GOÄ/GOZ/GOT
fee-schedule tables are maintained exclusively by the maintainer (regenerated
from the official source XML under [`data/input/`](data/input/)) — please
[report data errors as an issue](.github/ISSUE_TEMPLATE/data_error.yml) rather
than hand-editing the generated tables. Found a vulnerability? See
[`SECURITY.md`](SECURITY.md).

## License

[Apache License 2.0](LICENSE).

Copyright 2026 Bastian Rang and contributors. The same notice lives in
[`NOTICE`](NOTICE), which § 4(d) of the license requires downstream distributions
to reproduce; it is kept to that one line for exactly that reason.

### Third-party components

The UI primitives under `src/lib/components/ui/` — the shared set in
[`packages/ui/`](packages/ui/) and the frontend-only additions in `apps/frontend/` —
are [shadcn-svelte](https://shadcn-svelte.com/) components, added and updated by
its CLI (see the `ui` alias in each package's `components.json`), and the agent skill
under [`.agents/skills/shadcn/`](.agents/skills/shadcn/) is vendored from
[shadcn/ui](https://github.com/shadcn-ui/ui) (pinned in
[`skills-lock.json`](skills-lock.json)). Both remain under their own upstream
licenses and therefore carry no header of ours — including the locally renamed
and trimmed variants, which are derivatives rather than original work. The
license terms of all redistributed npm dependencies are enforced by
[`scripts/check-licenses.mjs`](scripts/check-licenses.mjs) (see
[Security & supply-chain automation](#security--supply-chain-automation)).

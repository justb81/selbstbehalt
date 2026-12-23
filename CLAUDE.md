<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
# CLAUDE.md

Guidance for Claude Code (claude.ai/code) working in this repository.

**[`docs/architecture.md`](docs/architecture.md) is the single source of truth** (German, arc42): follow it, and put new content in the chapter it belongs to. This file holds the binding rules and the traps; for everything else follow the § references. Decisions live in `docs/adr/`, indexed in §9: a new one gets an ADR from `0000-template.md` plus a row there; a changed one is superseded by a new ADR, never rewritten. Status and order of work: `docs/roadmap.md` and the GitHub issues.

## What this is

**selbstbehalt** (working title "PKV Manager") is a self-hostable, privacy-first PWA for German private health insurance (PKV): manage contracts, capture and check doctor invoices (GOÄ/GOZ/GOT), and run the **Günstigerprüfung** — submit an invoice, or self-pay to keep the Beitragsrückerstattung (BRE) streak (§1.1). Domain names stay German where the architecture doc uses them (`selbstbehalt`, `bre_structure`, `eligible_amount`); UI text is `de-DE` (§2.3).

pnpm workspaces (§5.1): `apps/frontend` (SvelteKit, Svelte 5 PWA), `apps/backend` (Hono + SQLite/Drizzle, port 8080), `apps/goae-waechter` (backend-free demo), `packages/medic-invoice-check` (scan and review), `packages/fee-rules` (fee tables, parser, rule checks), `packages/shared` (Zod schemas, types, domain helpers), `packages/ui` (shared shadcn-svelte primitives). Deployed with Docker Compose in a home network, optionally via VPN (§7).

## Commands

From the repo root:

- `pnpm lint` / `typecheck` / `test` / `build` — CI gate; `pnpm test:e2e` for Playwright; `pnpm format:check` / `format`.
- `pnpm --filter @selbstbehalt/backend db:generate` / `db:migrate` / `db:seed`.
- `pnpm fees:build` / `fees:validate` — regenerate/check the fee tables from `data/input/{goae,goz,got}/*.xml`.
- `pnpm ocr:models` — fetch the OCR models, served locally under `/models/**` (§8.2).

## Non-negotiable design constraints (Privacy by Design, §2.2/§8.1)

These override convenience:

- **Invoice images never leave the client.** OCR runs in the browser (in a Web Worker, never on the UI thread); only structured JSON metadata goes to the backend. Images are not persisted: the full-resolution frame is dropped after OCR, the downscaled review copy (`ocr/preview.ts`) lives in component state only. Saving a file would need an explicit user opt-in; no such feature exists.
- **No server-side AI/LLM.** All inference is client-side; the backend stays ~128 MB RAM, no GPU.
- **No third-party dependencies at runtime** — no analytics, no external CDN loading.
- Health data falls under Art. 9 DSGVO; treat invoice content and diagnoses as maximally sensitive.

## Domain core

Keep both algorithms well-tested.

- **Data model (§5.5):** a `contract` holds insurer, number and `policyholder_id`; BRE sits per person in `insured_persons`; tariff, premium history, Selbstbehalt and benefits sit per Tarifbaustein in `tariff_components` (at least one per insured person, ADR-0025). Invoices and BRE periods reference the **insured person**, not the contract. IDs are UUIDs (TEXT PK), money is `REAL` in EUR, JSON columns are TEXT.
- **Invoice check (§8.3):** deterministic parser plus static tables in `packages/fee-rules` (`src/goae-parser.ts`, `src/data/{goae,goz,got}.json`, ~4 000 codes). It checks every rule of a code — §5 Steigerungsfaktor, amount = Basis × Faktor × Anzahl, cross-Ziffer constraints — and flags `is_valid = false` with `flag_reason`. The tables are generated, never hand-edited, and maintained exclusively by the maintainer (@justb81); external PRs need his review and merge (§2.2).
- **Günstigerprüfung (§8.5, `apps/frontend/src/lib/utils/guenstiger-pruefung.ts`):** per insured person × Leistungsjahr, submit when `max(0, R_Y − S) > NPV(ΔBRE)` (`R_Y` reimbursable amount of the year, `S` Selbstbehalt, summed per Tarifbaustein; NPV of the forfeited BRE, default 3 % p.a.). There is **no tax term**: a §33-EStG Steuervorteil is deliberately out of scope (§8.5.4, issue #64 not planned) — do not reintroduce it. Reimbursement estimates come from the Erstattungs-Engine (§8.4).
- **REST (§5.4** is the authoritative list): a new endpoint needs a matching MCP tool in `apps/backend/src/mcp/`. Auth is reverse-proxy Basic Auth or an optional `X-API-Key` (§7.3).

## Conventions

- **UI-Standard: shadcn-svelte + Tailwind CSS v4 (verbindlich, §8.7).** Ausschließlich shadcn-svelte-Komponenten und Tailwind-Utilities: kein Custom-CSS, keine `<style>`-Blöcke in `.svelte`-Dateien, keine eigenen CSS-Klassen für Layout, Karten, Tabellen, Buttons, Badges, Formulare oder Modals. Von mehr als einem Paket genutzte Primitiven liegen **einmal** in `packages/ui` (Pflege: `packages/ui/README.md`), nur Frontend-eigene unter `apps/frontend/src/lib/components/ui/`.
- **Verlinkbarer Zustand gehört in die URL** (§8.7), nur über `#lib/utils/url-state.ts`; die Parameter je Route sind ein öffentlicher Vertrag (§5.2). Freier Suchtext gehört **nicht** hinein (er nennt Praxen): dafür `export const snapshot`. Navigation sind echte `<a href>`, nie `onclick={() => goto(...)}`.
- Validate API payloads and forms with Zod; date and BRE-streak math uses `date-fns` (§4.2).
- **Determinism (§8.8):** domain utils take an injectable `asOf`, no hidden `Date.now()`.
- **Coverage (§8.8):** `src/lib/utils/**` and `packages/fee-rules` stay ≥ 90 %; every new util gets a `.test.ts` (`pnpm --filter @selbstbehalt/frontend test:coverage`).
- **SPDX header pair on every first-party file** (rule: `CONTRIBUTING.md`); `pnpm headers:check --fix`. Exclusions only with a reason in the script, never our copyright on third-party code.
- **Commits:** Conventional Commits with a lowercase, non-sentence-case subject (`feat(frontend): add …`); Husky lints and formats staged files.

## Domain rules that are easy to break

- **Status (§6.2):** four derived tracks (`review`, `clarification`, `payment`, `submission`), no `status` column; order events by rowid. A corrected invoice is saved **into the same invoice**, never as a second record.
- **One engine (§8.4/§8.5):** never re-implement the decision, reimbursement or label rules in a view. `lostBREValue_NPV` is `0` below `S` or with a broken streak; the potential value is `calculateBRELadderNPV`. Invoices need `priorClaims` for cross-invoice tariff caps.
- **`refund_amount` is recognised, not paid out** (§8.5.1): never compute „selbst getragen“ as Σ charged − Σ refund.
- **`0` ≠ unknown** (§5.5, §8.6): `eligible_amount = 0` is „nothing reimbursable“, `null` is unknown; a value that failed to load renders `—`, never `0`. Independent reads use `allSettled` + `partial-load.ts`, not `.catch(() => [])`; „server unreachable“ is not offline.
- **Tarifbausteine (§5.5, §8.5.1):** which one pays a position (whose Selbstbehalt applies) decides only `componentFor`; a premium is read for a day or year (`monthlyPremiumAt`, `brePremiumOfYear`), never as „the" premium. A paying component without benefits makes the refund unknown (`coverOf`), not 0.
- **`goae_category` ≠ `benefit_category`** (§8.4): fee schedule vs. tariff area; only the latter sets the reimbursement %.
- **Practices (§5.5):** `invoices.provider_name` always equals the name of its practice. Write it only through `apps/backend/src/lib/providers.ts`; link by equal name or learned spelling, and make anything merely similar a question to the user, never an automatic match.
- **Billing services (§5.5, ADR-0024):** `invoices.payee_name` of a linked invoice always equals the name of its billing service. Write it only through `apps/backend/src/lib/billing-services.ts`; who is the practice itself decides `isPracticeItself`.
- **Zahlungsziel ≠ Zahlungsdatum** (§5.5): use `resolvePaymentDueDate`; a future `paid_on` is a Terminüberweisung, never overdue.
- **Transfer data (§5.5, ADR-0023):** `iban`, `payee_name`, `payment_reference` are a copy per invoice; `null` payee = the practice, `null` reference = the invoice number, so read them through `transferOf`. Only **paid** invoices vouch for an IBAN (`checkAccount`).
- **Naming (§5.4):** insured persons only via `insuredPersonLabel(...)`, never the tariff or `kvnr`.
- **„Heute“ (§5.2):** new states or tracks go into its rule table, not into another list or tile. The invoice list (`utils/invoice-groups.ts`) reuses its tasks and always gets **all** invoices plus a filter, never a pre-filtered list. The invoice page (`utils/invoice-steps.ts`) takes its one main button from the same rules. The list stays beside it (`routes/invoices/+layout.svelte`): call `markInvoicesChanged()` after a change, else it shows the old state.
- **„Familie“ (§5.2):** all pages below `/family` share one load, `getFamily()` from `lib/stores/family.svelte.ts`; call `family.load()` after a change, else the list beside shows the old state. The words of the yearly verdict come only from `utils/year-status.ts`.
- **No fan-outs** (§5.4): `insured.listAll()` and `invoices.listWithPositions()`, not one request per row.
- **`CORS_ORIGINS` is also the CSRF write allow-list** (§7.3); `*` does not count.

## Gotchas

- **`#lib/*`, not `$lib/*`:** subpath imports resolve no extensions and no `index` files — write `#lib/api/index.js` (`.js` for `.ts` sources, `.svelte` stays), also in `vi.mock(...)`. `$lib` in `packages/ui` is only the shadcn CLI alias.
- **E2E:** three profiles (`README.md`, „E2E profiles“). A page calling a new endpoint needs a mock in `mockBackend` (`apps/frontend/e2e/fixtures.ts`), else a11y/responsive specs go stale; new routes and states go into `ROUTES` in `e2e/a11y.spec.ts` (§8.7). Block the backend with `abortApi`, never a `**/api/**` glob (it also hits `/src/lib/api`). The integration profile must set `CORS_ORIGINS` to the dev-server origin, else browser writes get 403.
- **e2e in this sandbox:** the pinned browser is not installed; run `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm --filter @selbstbehalt/frontend exec playwright test <spec> --project=chromium`.
- **`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`** (7-day cooldown; typically a Dependabot PR): edit the manifest, then `pnpm install --lockfile-only` **locally** and check the lockfile diff touches only that package. **Never** run `pnpm clean --lockfile`, **never** extend `minimumReleaseAgeExclude`. Background: `README.md`, „Dependency hygiene“.
- Form primitives, `svelte/no-navigation-without-resolve`: read `packages/ui/README.md` and the comments in the components using them and in `eslint.config.js`.

## Repository hygiene & change policy

- **No outdated content in the repo.** Code, docs, comments, examples and configuration always reflect the current state: update everything a change touches in the same change, leave no stale references, dead code or superseded files, and fix or remove outdated content you find.
- **Find affected docs mechanically:** run `pnpm docs:affected` before pushing (it compares the commits against `origin/main`, not the working tree) and read every passage it prints. Searching for new names finds only the chapter that catalogues them, not the cross-cutting one describing the behaviour you changed. An issue's „Umsetzung“ list is a floor, not a ceiling.
- **No backward-compatibility guarantee by default.** For interfaces, APIs, schemas, data formats and config, take the clean result: no shims, deprecation layers, dual paths or migration fallbacks unless explicitly requested; update all consumers directly.

## Issue & PR workflow

- **Tick off completed checkboxes** in the addressed issue(s) as part of the same work.
- **Auto-close from the PR:** one `Closes #<n>` line per fully resolved issue; `Refs #<n>` for partially touched ones.

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Development seed data. Wipes the tables and inserts representative invoice
// chains (Person → Vertrag → versicherte Person → Bausteine → Praxis → Rechnung → Positionen →
// Statusereignisse → Einreichung → BRE-Periode) so the API has something to
// serve locally. Run via `pnpm --filter backend db:seed`.
//
// Invoice 1 (geprüft): one compliant + one flagged GOÄ position, not yet submitted.
// Invoice 2 (erstattet): GOZ positions from two Leistungsjahre (2024 + 2025) — the
// canonical multi-year scenario from Issue #139 §7.1. Fully reimbursed.
//
// NEVER run this against a production database — it deletes existing rows.

import { fileURLToPath } from 'node:url';

import {
  breLadder,
  fullCover,
  MUSTERMANN_BERATUNG,
  MUSTERMANN_ERIKA,
  MUSTERMANN_ERIKA_COVER,
  MUSTERMANN_INSURER,
  MUSTERMANN_LENA,
  MUSTERMANN_LENA_COVER,
  STEIGERUNG_FLAG_REASON,
} from '@selbstbehalt/shared/testing';

import { loadConfig } from '../config.js';
import { createDb, type DbHandle } from './client.js';
import { runMigrations } from './migrate.js';
import {
  billingServices,
  brePeriods,
  contracts,
  insuredPersons,
  invoicePositions,
  invoiceStatusEvents,
  invoices,
  persons,
  providerAliases,
  providers,
  schema,
  submissions,
  tariffComponents,
} from './schema.js';

/** Insert the example dataset into an already-migrated database. */
export function seed(handle: DbHandle): void {
  const { db } = handle;

  // Clear in FK-safe order: `schema` lists parents before children.
  for (const table of Object.values(schema).reverse()) {
    db.delete(table).run();
  }

  // Versicherungsnehmer (policyholder) plus a covered family member.
  const person = db.insert(persons).values(MUSTERMANN_ERIKA).returning().get();
  const child = db.insert(persons).values(MUSTERMANN_LENA).returning().get();

  const contract = db
    .insert(contracts)
    .values({
      policyholder_id: person.id,
      insurer_name: MUSTERMANN_INSURER,
      contract_number: 'KV-12345678',
      type: 'vollversicherung',
      start_date: '2024-01-01',
    })
    .returning()
    .get();

  // The policyholder's own cover on the contract: KVNR and BRE, then two components.
  const insured = db
    .insert(insuredPersons)
    .values({
      contract_id: contract.id,
      person_id: person.id,
      kvnr: 'A123456780',
      start_date: '2024-01-01',
      bre_structure: breLadder('2025-07-01'),
    })
    .returning()
    .get();
  db.insert(tariffComponents)
    .values([
      {
        insured_person_id: insured.id,
        ...MUSTERMANN_ERIKA_COVER,
        tariff_name: 'KomfortSelect',
        premiums: [
          { valid_from: '2024-01-01', monthly_premium: 421.8 },
          { valid_from: '2026-01-01', monthly_premium: 452.3 },
        ],
        included_benefits: {
          benefits: [
            ...fullCover('ambulant', 'stationaer', 'zahnbehandlung').benefits,
            { category: 'zahnersatz', waiting_period_months: 8, tiers: [{ up_to: null, pct: 80 }] },
          ],
        },
      },
      {
        insured_person_id: insured.id,
        kind: 'pflege',
        tariff_name: 'PVN',
        bre_relevant: false,
        premiums: [{ valid_from: '2024-01-01', monthly_premium: 48.2 }],
      },
    ])
    .run();

  // A second insured person (child) on the same contract, own KVNR and tariff.
  const insuredChild = db
    .insert(insuredPersons)
    .values({
      contract_id: contract.id,
      person_id: child.id,
      kvnr: 'A123456781',
      start_date: '2024-01-01',
    })
    .returning()
    .get();
  db.insert(tariffComponents)
    .values({
      insured_person_id: insuredChild.id,
      ...MUSTERMANN_LENA_COVER,
      included_benefits: fullCover('ambulant', 'stationaer', 'zahnbehandlung'),
    })
    .run();

  const doctor = db
    .insert(providers)
    .values({
      name: 'Dr. med. Müller',
      provider_type: 'arzt',
      phone: '030 23125 410',
      email: 'praxis@mueller.example',
    })
    .returning()
    .get();
  db.insert(providerAliases)
    .values({ alias_key: 'dr mod muller', provider_id: doctor.id, alias: 'Dr. mod. Müller' })
    .run();
  const dentist = db
    .insert(providers)
    .values({ name: 'Zahnarztpraxis Dr. Weber', provider_type: 'zahnarzt' })
    .returning()
    .get();

  const billingService = db
    .insert(billingServices)
    .values({
      name: 'Muster-Abrechnung GmbH',
      phone: '030 23125 700',
      portal_url: 'https://portal.muster-abrechnung.example',
    })
    .returning()
    .get();

  // ── Invoice 1: geprüft, nicht eingereicht ──────────────────────────────────
  // Gemischte Rechnung: zwei GOÄ-Positionen (eine regelkonform, eine überschreitend)
  // plus eine Arznei-/Hilfsmittel-Position (Anzahl × Basis, pauschal 100 % erstattet).
  // eligible_amount = 10.72 + 49.90 = 60.62
  const invoice1 = db
    .insert(invoices)
    .values({
      insured_person_id: insured.id,
      invoice_date: '2026-06-01',
      // Zahlungsziel laut Rechnung ("zahlbar innerhalb 14 Tagen") statt der 30-Tage-Regel.
      payment_due_date: '2026-06-15',
      invoice_number: 'R-2026-0042',
      provider_id: doctor.id,
      provider_name: doctor.name,
      provider_type: 'arzt',
      total_amount: 131.01,
      iban: 'DE02120300000000202051',
      payee_name: billingService.name,
      billing_service_id: billingService.id,
      eligible_amount: 60.62,
    })
    .returning()
    .get();

  db.insert(invoicePositions)
    .values([
      {
        invoice_id: invoice1.id,
        ...MUSTERMANN_BERATUNG,
        description: 'Beratung, auch mittels Fernsprecher',
        treatment_date: '2026-06-01',
        eligible_amount: 10.72,
        is_valid: true,
      },
      {
        invoice_id: invoice1.id,
        goae_number: '0340',
        goae_category: 'GOÄ',
        description: 'Erörterung (mind. 20 Min.)',
        multiplier: 3.5,
        base_amount: 20.11,
        charged_amount: 70.39,
        treatment_date: '2026-06-01',
        eligible_amount: null, // nicht erstattungsfähig (Steigerungsfaktor überschritten)
        is_valid: false,
        flag_reason: STEIGERUNG_FLAG_REASON,
      },
      {
        // Arznei-/Hilfsmittel per Rezept: keine Ziffer, Faktor fix 1, Betrag = Anzahl × Basis.
        invoice_id: invoice1.id,
        goae_number: '',
        goae_category: 'Arznei-/Hilfsmittel',
        description: 'Orthopädische Einlagen (Sanitätshaus)',
        quantity: 2,
        multiplier: 1,
        base_amount: 24.95,
        charged_amount: 49.9,
        treatment_date: '2026-06-01',
        eligible_amount: 49.9, // pauschal 100 % (§8.4)
        is_valid: true,
      },
    ])
    .run();

  db.insert(invoiceStatusEvents)
    .values([
      { invoice_id: invoice1.id, track: 'review', status: 'neu' },
      {
        invoice_id: invoice1.id,
        track: 'review',
        status: 'geprüft',
        note: 'GOÄ-Prüfung abgeschlossen',
      },
    ])
    .run();

  // ── Invoice 2: erstattet — Positionen aus zwei Leistungsjahren (§7.1) ──────
  // GOZ-Rechnung mit Leistungen aus 2024 und 2025. Zeigt, dass das Leistungsdatum
  // je Position die BRE-Jahreszuordnung bestimmt (Issue #139).
  // eligible_amount = 40.92 + 496.0 = 536.92
  const invoice2 = db
    .insert(invoices)
    .values({
      insured_person_id: insured.id,
      invoice_date: '2025-11-15',
      payment_due_date: '2025-12-15',
      invoice_number: 'R-2025-0089',
      provider_id: dentist.id,
      provider_name: dentist.name,
      provider_type: 'zahnarzt',
      total_amount: 620.0,
      iban: 'DE89370400440532013000',
      eligible_amount: 536.92,
    })
    .returning()
    .get();

  db.insert(invoicePositions)
    .values([
      {
        invoice_id: invoice2.id,
        goae_number: '0040',
        goae_category: 'GOZ',
        description: 'Befundaufnahme und Beratung',
        multiplier: 2.3,
        base_amount: 17.79,
        charged_amount: 40.92,
        treatment_date: '2024-12-10', // ← Leistungsjahr 2024
        eligible_amount: 40.92,
        refund_amount: 40.92,
        is_valid: true,
      },
      {
        invoice_id: invoice2.id,
        goae_number: '2060',
        goae_category: 'GOZ',
        description: 'Versorgung eines Zahnes mit einer Vollkrone',
        multiplier: 3.5,
        base_amount: 159.67,
        charged_amount: 579.08,
        treatment_date: '2025-10-22', // ← Leistungsjahr 2025
        eligible_amount: 496.0,
        refund_amount: 396.8, // 80 % der erstattungsfähigen Menge (Zahnersatz-Tarif)
        is_valid: true,
      },
    ])
    .run();

  db.insert(submissions)
    .values({
      invoice_id: invoice2.id,
      submitted_via: 'app',
      expected_refund: 536.92,
      submitted_at: '2025-11-20T10:00:00.000Z',
      refund_date: '2025-12-05',
    })
    .run();

  db.insert(invoiceStatusEvents)
    .values([
      { invoice_id: invoice2.id, track: 'review', status: 'neu' },
      { invoice_id: invoice2.id, track: 'review', status: 'geprüft' },
      {
        invoice_id: invoice2.id,
        track: 'payment',
        status: 'bezahlt',
        changed_at: '2025-11-25T00:00:00.000Z',
        note: 'Eigenanteil überwiesen',
      },
      {
        invoice_id: invoice2.id,
        track: 'submission',
        status: 'eingereicht',
        note: 'Per App eingereicht',
      },
      {
        invoice_id: invoice2.id,
        track: 'submission',
        status: 'erstattet',
        note: 'Erstattung eingegangen am 05.12.2025',
      },
    ])
    .run();

  db.insert(brePeriods)
    .values({
      insured_person_id: insured.id,
      year: 2026,
      streak_years: 0,
      bre_amount: 0,
      projected_bre: 452.3,
    })
    .run();
}

function seedCli(): void {
  const { databasePath } = loadConfig();
  const handle = createDb(databasePath);
  try {
    runMigrations(handle);
    seed(handle);
    console.log(`Seeded example data into ${databasePath}`);
  } finally {
    handle.sqlite.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  seedCli();
}

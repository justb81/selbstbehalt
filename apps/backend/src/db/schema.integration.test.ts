// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration test for the database layer: applies the checked-in migrations to
// a fresh in-memory database, then exercises the full entity chain (insert +
// read-back), JSON columns, defaults, and foreign-key cascade behaviour.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { GoaeCategory } from '@selbstbehalt/shared';
import { eq, getTableName } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from './client.js';
import { runMigrations } from './migrate.js';
import { seed } from './seed.js';
import {
  brePeriods,
  contracts,
  insuredPersons,
  invoiceCurrentStatus,
  invoicePositions,
  invoiceStatusEvents,
  invoices,
  persons,
  schema,
  submissions,
} from './schema.js';

let handle: DbHandle;

beforeEach(() => {
  handle = createDb(':memory:');
  runMigrations(handle);
});

afterEach(() => {
  handle.sqlite.close();
});

describe('migrations', () => {
  it('create every table of the schema', () => {
    const rows = handle.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[];
    const names = rows.map((r) => r.name);
    for (const table of Object.values(schema).map(getTableName)) {
      expect(names).toContain(table);
    }
  });
});

describe('entity chain', () => {
  it('persists Person → Vertrag → versicherte Person → Rechnung → Position and reads it back', () => {
    const { db } = handle;

    const person = db.insert(persons).values({ name: 'Max Mustermann' }).returning().get();
    expect(person.id).toMatch(/[0-9a-f-]{36}/);
    expect(person.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const contract = db
      .insert(contracts)
      .values({
        policyholder_id: person.id,
        insurer_name: 'Allianz',
        type: 'vollversicherung',
        start_date: '2024-01-01',
      })
      .returning()
      .get();

    const insured = db
      .insert(insuredPersons)
      .values({
        contract_id: contract.id,
        person_id: person.id,
        kvnr: 'A123456789',
        monthly_premium: 400,
      })
      .returning()
      .get();
    // DEFAULT 0 applied by the DB.
    expect(insured.self_retention).toBe(0);

    const invoice = db
      .insert(invoices)
      .values({
        insured_person_id: insured.id,
        invoice_date: '2026-06-01',
        provider_name: 'Dr. Schmidt',
        total_amount: 120.5,
      })
      .returning()
      .get();
    // Lifecycle state is derived (no status column); the view falls back to the
    // ground state of every track when the invoice has no events yet.
    const current = db
      .select()
      .from(invoiceCurrentStatus)
      .where(eq(invoiceCurrentStatus.invoice_id, invoice.id))
      .get();
    expect(current).toMatchObject({
      review: 'neu',
      clarification: 'keine_rückfrage',
      payment: 'offen',
      submission: 'nicht_eingereicht',
      asked_on: null,
      paid_on: null,
    });

    const position = db
      .insert(invoicePositions)
      .values({
        invoice_id: invoice.id,
        goae_number: '0340',
        treatment_date: '2026-06-01',
        multiplier: 2.3,
        base_amount: 20.11,
        charged_amount: 46.25,
        is_valid: true,
      })
      .returning()
      .get();
    // BOOLEAN round-trips as a real boolean (integer mode).
    expect(position.is_valid).toBe(true);

    const readBack = db.select().from(invoicePositions).all();
    expect(readBack).toHaveLength(1);
    expect(readBack[0]?.goae_number).toBe('0340');
  });

  it('stores and round-trips JSON columns (bre_structure, included_benefits)', () => {
    const { db } = handle;
    const person = db.insert(persons).values({ name: 'JSON Tester' }).returning().get();
    const contract = db
      .insert(contracts)
      .values({
        policyholder_id: person.id,
        insurer_name: 'DKV',
        type: 'zusatztarif',
        start_date: '2025-01-01',
      })
      .returning()
      .get();
    const insured = db
      .insert(insuredPersons)
      .values({
        contract_id: contract.id,
        person_id: person.id,
        monthly_premium: 80,
        bre_structure: {
          type: 'staffel',
          levels: [{ claim_free_years: 1, bre_years: 1, pct_of_premium: 100 }],
          current_streak_start: '2025-01-01',
        },
        included_benefits: {
          benefits: [
            { category: 'zahnbehandlung', tiers: [{ up_to: null, pct: 90 }] },
            { category: 'heilmittel', tiers: [{ up_to: null, pct: 100 }] },
          ],
        },
      })
      .returning()
      .get();

    expect(insured.bre_structure?.levels[0]?.bre_years).toBe(1);
    expect(insured.included_benefits?.benefits[0]?.category).toBe('zahnbehandlung');
    expect(insured.included_benefits?.benefits[1]?.tiers?.[0]?.pct).toBe(100);
  });

  it('cascades deletes from contract down to insured persons, invoices and positions', () => {
    const { db } = handle;
    seed(handle);

    expect(db.select().from(invoices).all().length).toBeGreaterThan(0);
    expect(db.select().from(invoicePositions).all().length).toBeGreaterThan(0);

    db.delete(contracts).run();

    expect(db.select().from(insuredPersons).all()).toHaveLength(0);
    expect(db.select().from(invoices).all()).toHaveLength(0);
    expect(db.select().from(invoicePositions).all()).toHaveLength(0);
    expect(db.select().from(invoiceStatusEvents).all()).toHaveLength(0);
    expect(db.select().from(submissions).all()).toHaveLength(0);
    expect(db.select().from(brePeriods).all()).toHaveLength(0);
  });

  it('rejects insuring the same person twice on one contract (unique index enforced)', () => {
    const { db } = handle;
    const person = db.insert(persons).values({ name: 'Doppelt Versichert' }).returning().get();
    const contract = db
      .insert(contracts)
      .values({
        policyholder_id: person.id,
        insurer_name: 'DKV',
        type: 'vollversicherung',
        start_date: '2024-01-01',
      })
      .returning()
      .get();
    const insure = () =>
      db
        .insert(insuredPersons)
        .values({ contract_id: contract.id, person_id: person.id, monthly_premium: 400 })
        .run();
    insure();
    expect(insure).toThrow();
  });

  it('rejects an invoice referencing a non-existent insured person (FK enforced)', () => {
    const { db } = handle;
    expect(() =>
      db
        .insert(invoices)
        .values({
          insured_person_id: 'missing-insured-id',
          invoice_date: '2026-01-01',
          provider_name: 'X',
          total_amount: 10,
        })
        .run(),
    ).toThrow();
  });
});

describe('seed', () => {
  it('is idempotent — re-running replaces rather than duplicates', () => {
    const { db } = handle;
    seed(handle);
    seed(handle);
    expect(db.select().from(persons).all()).toHaveLength(2);
    expect(db.select().from(invoicePositions).all()).toHaveLength(5);
  });
});

describe('migration 0005 — non-fee-schedule base_amount backfill', () => {
  // Exercise the checked-in migration SQL directly against a legacy-shaped row. The
  // full chain already ran in beforeEach, so we re-apply the statement to a freshly
  // inserted row: that also proves it is idempotent.
  const backfillSql = readFileSync(
    fileURLToPath(new URL('./migrations/0005_position_basis_backfill.sql', import.meta.url)),
    'utf8',
  );

  /** Insert an invoice + one position with raw column values, bypassing the write-side schema. */
  function insertPosition(cols: {
    goae_category: GoaeCategory | null;
    quantity: number;
    base_amount: number;
    charged_amount: number;
  }): string {
    const { db } = handle;
    const person = db.insert(persons).values({ name: 'Legacy' }).returning().get();
    const contract = db
      .insert(contracts)
      .values({
        policyholder_id: person.id,
        insurer_name: 'X',
        type: 'vollversicherung',
        start_date: '2024-01-01',
      })
      .returning()
      .get();
    const insured = db
      .insert(insuredPersons)
      .values({ contract_id: contract.id, person_id: person.id, monthly_premium: 100 })
      .returning()
      .get();
    const invoice = db
      .insert(invoices)
      .values({
        insured_person_id: insured.id,
        invoice_date: '2025-01-15',
        provider_name: 'Y',
        total_amount: cols.charged_amount,
      })
      .returning()
      .get();
    return db
      .insert(invoicePositions)
      .values({
        invoice_id: invoice.id,
        goae_number: '',
        goae_category: cols.goae_category,
        quantity: cols.quantity,
        treatment_date: '2025-01-15',
        multiplier: 1,
        base_amount: cols.base_amount,
        charged_amount: cols.charged_amount,
      })
      .returning()
      .get().id;
  }

  const readBase = (id: string) =>
    handle.db.select().from(invoicePositions).where(eq(invoicePositions.id, id)).get()?.base_amount;

  it('reconstructs base_amount = charged_amount for a legacy Auslagenersatz row (quantity 1)', () => {
    const id = insertPosition({
      goae_category: 'Auslagenersatz',
      quantity: 1,
      base_amount: 0,
      charged_amount: 5,
    });
    handle.sqlite.exec(backfillSql);
    expect(readBase(id)).toBe(5);
  });

  it('divides by quantity for a multi-unit Arznei-/Hilfsmittel row', () => {
    const id = insertPosition({
      goae_category: 'Arznei-/Hilfsmittel',
      quantity: 4,
      base_amount: 0,
      charged_amount: 50,
    });
    handle.sqlite.exec(backfillSql);
    expect(readBase(id)).toBe(12.5);
  });

  it('converges (does not drift) for a non-evenly-divisible amount — the accepted residual', () => {
    // quantity 3 / charged 10.00 has no exact 2-decimal per-unit Basis: base = 3.33 and
    // 3 × 3.33 = 9.99 ≠ 10.00, so the row stays a (read-tolerated) invariant violator.
    // The backfill must rewrite it to the same 3.33 on every run rather than drift.
    const id = insertPosition({
      goae_category: 'Auslagenersatz',
      quantity: 3,
      base_amount: 0,
      charged_amount: 10,
    });
    handle.sqlite.exec(backfillSql);
    expect(readBase(id)).toBe(3.33);
    handle.sqlite.exec(backfillSql);
    expect(readBase(id)).toBe(3.33);
  });

  it('leaves GOÄ positions and already-consistent rows untouched, and is idempotent', () => {
    const goae = insertPosition({
      goae_category: 'GOÄ',
      quantity: 1,
      base_amount: 20.11,
      charged_amount: 46.25,
    });
    const consistent = insertPosition({
      goae_category: 'Auslagenersatz',
      quantity: 2,
      base_amount: 3,
      charged_amount: 6,
    });
    handle.sqlite.exec(backfillSql);
    handle.sqlite.exec(backfillSql);
    expect(readBase(goae)).toBe(20.11);
    expect(readBase(consistent)).toBe(3);
  });
});

describe('migration journal', () => {
  it('has strictly increasing timestamps', () => {
    // Drizzle runs a migration only if its `when` is later than the last applied one; an
    // equal or earlier value (two branches merged) would skip it without an error.
    const { entries } = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('./migrations/meta/_journal.json', import.meta.url)),
        'utf8',
      ),
    ) as { entries: { when: number }[] };
    const times = entries.map((entry) => entry.when);
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
  });
});

describe('migration 0010 — bre_structure level keys', () => {
  // Same approach as for 0005: the chain already ran in beforeEach, so the statement
  // is re-applied to rows written afterwards.
  const tag = '0010_bre_structure_level_keys';
  const renameSql = readFileSync(
    fileURLToPath(new URL(`./migrations/${tag}.sql`, import.meta.url)),
    'utf8',
  );

  /** Store `bre_structure` as raw text, bypassing the typed column. */
  function insertStructure(breStructure: string | null): string {
    const { db } = handle;
    const person = db.insert(persons).values({ name: 'Legacy' }).returning().get();
    const contract = db
      .insert(contracts)
      .values({
        policyholder_id: person.id,
        insurer_name: 'X',
        type: 'vollversicherung',
        start_date: '2013-01-01',
      })
      .returning()
      .get();
    const { id } = db
      .insert(insuredPersons)
      .values({ contract_id: contract.id, person_id: person.id, monthly_premium: 100 })
      .returning()
      .get();
    handle.sqlite
      .prepare('UPDATE insured_persons SET bre_structure = ? WHERE id = ?')
      .run(breStructure, id);
    return id;
  }

  const readRaw = (id: string) =>
    handle.sqlite
      .prepare('SELECT bre_structure FROM insured_persons WHERE id = ?')
      .pluck()
      .get(id) as string | null;

  const staffel = (levels: object[]) =>
    JSON.stringify({ type: 'staffel', levels, current_streak_start: '2013-01-01' });

  it('is registered in the migration journal', () => {
    const journal = readFileSync(
      fileURLToPath(new URL('./migrations/meta/_journal.json', import.meta.url)),
      'utf8',
    );
    expect(journal).toContain(`"tag": "${tag}"`);
  });

  it('renames the legacy keys, converting months to years and keeping the level order', () => {
    const id = insertStructure(
      staffel([
        { leistungsfrei_months: 12, bre_months: 1, pct_of_premium: 100 },
        { leistungsfrei_months: 30, bre_months: 2.5, pct_of_premium: 90 },
        { leistungsfrei_months: 36, fixed_amount_eur: 300 },
      ]),
    );
    handle.sqlite.exec(renameSql);
    expect(JSON.parse(readRaw(id)!)).toEqual({
      type: 'staffel',
      current_streak_start: '2013-01-01',
      levels: [
        { claim_free_years: 1, bre_years: 1, pct_of_premium: 100 },
        { claim_free_years: 3, bre_years: 2.5, pct_of_premium: 90 },
        { claim_free_years: 3, fixed_amount_eur: 300 },
      ],
    });

    const once = readRaw(id);
    handle.sqlite.exec(renameSql);
    expect(readRaw(id)).toBe(once);
  });

  it.each([
    ['already uses the new keys', staffel([{ claim_free_years: 1, bre_years: 1 }])],
    ['has both keys', staffel([{ leistungsfrei_months: 24, claim_free_years: 99 }])],
    ['has empty levels', staffel([])],
    ['has no levels', '{ "type": "staffel" }'],
    ['is not valid JSON', 'kaputt'],
    ['is NULL', null],
  ])('leaves a structure that %s byte for byte', (_case, stored) => {
    const id = insertStructure(stored);
    handle.sqlite.exec(renameSql);
    expect(readRaw(id)).toBe(stored);
  });
});

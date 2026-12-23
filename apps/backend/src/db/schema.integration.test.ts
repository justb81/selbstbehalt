// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration test for the database layer: applies the checked-in migrations to
// a fresh in-memory database, then exercises the full entity chain (insert +
// read-back), JSON columns, defaults, and foreign-key cascade behaviour.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { uuid, type GoaeCategory } from '@selbstbehalt/shared';
import { breLadder, fullCover, premium } from '@selbstbehalt/shared/testing';
import { eq, getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createDb } from './client.js';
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
  tariffComponents,
} from './schema.js';
import { useTestApp } from '../test/setup.js';

const ctx = useTestApp();

describe('migrations', () => {
  it('create every table of the schema', () => {
    const rows = ctx.handle.sqlite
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
    const { db } = ctx;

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
      })
      .returning()
      .get();
    // DEFAULT 0 applied by the DB.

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

  it('stores and round-trips JSON columns (bre_structure, included_benefits, premiums)', () => {
    const { db } = ctx;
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
        bre_structure: breLadder('2025-01-01', 1),
      })
      .returning()
      .get();
    const cover = db
      .insert(tariffComponents)
      .values({
        insured_person_id: insured.id,
        kind: 'zahn',
        premiums: premium(80),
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
    expect(cover.included_benefits?.benefits[0]?.category).toBe('zahnbehandlung');
    expect(cover.included_benefits?.benefits[1]?.tiers?.[0]?.pct).toBe(100);
    expect(cover.premiums).toEqual(premium(80));
    expect(cover).toMatchObject({ self_retention: 0, bre_relevant: true });
  });

  it('cascades deletes from contract down to insured persons, invoices and positions', () => {
    const { db } = ctx;
    seed(ctx.handle);

    expect(db.select().from(invoices).all().length).toBeGreaterThan(0);
    expect(db.select().from(invoicePositions).all().length).toBeGreaterThan(0);

    db.delete(contracts).run();

    expect(db.select().from(insuredPersons).all()).toHaveLength(0);
    expect(db.select().from(tariffComponents).all()).toHaveLength(0);
    expect(db.select().from(invoices).all()).toHaveLength(0);
    expect(db.select().from(invoicePositions).all()).toHaveLength(0);
    expect(db.select().from(invoiceStatusEvents).all()).toHaveLength(0);
    expect(db.select().from(submissions).all()).toHaveLength(0);
    expect(db.select().from(brePeriods).all()).toHaveLength(0);
  });

  it('rejects insuring the same person twice on one contract (unique index enforced)', () => {
    const { db } = ctx;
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
      db.insert(insuredPersons).values({ contract_id: contract.id, person_id: person.id }).run();
    insure();
    expect(insure).toThrow();
  });

  it('rejects an invoice referencing a non-existent insured person (FK enforced)', () => {
    const { db } = ctx;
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
    const { db } = ctx;
    seed(ctx.handle);
    seed(ctx.handle);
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
    const { db } = ctx;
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
      .values({ contract_id: contract.id, person_id: person.id })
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
    ctx.db.select().from(invoicePositions).where(eq(invoicePositions.id, id)).get()?.base_amount;

  it('reconstructs base_amount = charged_amount for a legacy Auslagenersatz row (quantity 1)', () => {
    const id = insertPosition({
      goae_category: 'Auslagenersatz',
      quantity: 1,
      base_amount: 0,
      charged_amount: 5,
    });
    ctx.handle.sqlite.exec(backfillSql);
    expect(readBase(id)).toBe(5);
  });

  it('divides by quantity for a multi-unit Arznei-/Hilfsmittel row', () => {
    const id = insertPosition({
      goae_category: 'Arznei-/Hilfsmittel',
      quantity: 4,
      base_amount: 0,
      charged_amount: 50,
    });
    ctx.handle.sqlite.exec(backfillSql);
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
    ctx.handle.sqlite.exec(backfillSql);
    expect(readBase(id)).toBe(3.33);
    ctx.handle.sqlite.exec(backfillSql);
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
    ctx.handle.sqlite.exec(backfillSql);
    ctx.handle.sqlite.exec(backfillSql);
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
    const { db } = ctx;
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
      .values({ contract_id: contract.id, person_id: person.id })
      .returning()
      .get();
    ctx.handle.sqlite
      .prepare('UPDATE insured_persons SET bre_structure = ? WHERE id = ?')
      .run(breStructure, id);
    return id;
  }

  const readRaw = (id: string) =>
    ctx.handle.sqlite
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
    ctx.handle.sqlite.exec(renameSql);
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
    ctx.handle.sqlite.exec(renameSql);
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
    ctx.handle.sqlite.exec(renameSql);
    expect(readRaw(id)).toBe(stored);
  });
});

const migrationSql = (tag: string) =>
  readFileSync(fileURLToPath(new URL(`./migrations/${tag}.sql`, import.meta.url)), 'utf8');

/** A database with one insured person `ip` that stopped right before the migration `tag`. */
function databaseBefore(tag: string) {
  const { entries } = JSON.parse(
    readFileSync(
      fileURLToPath(new URL('./migrations/meta/_journal.json', import.meta.url)),
      'utf8',
    ),
  ) as { entries: { tag: string }[] };
  const { sqlite } = createDb(':memory:');
  const at = entries.findIndex((entry) => entry.tag === tag);
  for (const entry of entries.slice(0, at)) sqlite.exec(migrationSql(entry.tag));
  sqlite.exec(`
    INSERT INTO persons (id, name, created_at) VALUES ('p', 'Max', '2026-01-01T00:00:00Z');
    INSERT INTO contracts (id, policyholder_id, insurer_name, type, start_date, created_at)
      VALUES ('c', 'p', 'X', 'vollversicherung', '2020-01-01', '2026-01-01T00:00:00Z');
    INSERT INTO insured_persons (id, contract_id, person_id, monthly_premium, created_at)
      VALUES ('ip', 'c', 'p', 100, '2026-01-01T00:00:00Z');
  `);
  return sqlite;
}

describe('migration 0012 — practices', () => {
  function migrate(rows: { id: string; name: string; type?: string; date?: string }[]) {
    const sqlite = databaseBefore('0012_providers');
    const insert = sqlite.prepare(`
      INSERT INTO invoices
        (id, insured_person_id, invoice_date, provider_name, provider_type, total_amount, created_at)
        VALUES (?, 'ip', ?, ?, ?, 10, '2026-01-01T00:00:00Z')
    `);
    for (const row of rows) {
      insert.run(row.id, row.date ?? '2026-01-10', row.name, row.type ?? null);
      sqlite
        .prepare(
          `INSERT INTO invoice_status_events (id, invoice_id, track, status, changed_at)
           VALUES (?, ?, 'payment', 'bezahlt', '2026-01-12T00:00:00Z')`,
        )
        .run(`e-${row.id}`, row.id);
    }
    sqlite.exec(migrationSql('0012_providers'));
    return sqlite;
  }

  it('creates one practice per name and links every invoice, losing nothing', () => {
    const sqlite = migrate([
      { id: 'a', name: 'Klinik am Park', type: 'arzt', date: '2026-01-10' },
      { id: 'b', name: ' Klinik am Park ', type: 'krankenhaus', date: '2026-02-10' },
      { id: 'c', name: 'Kllnik am Pork' },
    ]);
    const providerRows = sqlite
      .prepare('SELECT id, name, provider_type FROM providers ORDER BY name')
      .all() as { id: string; name: string; provider_type: string | null }[];
    expect(providerRows).toMatchObject([
      { name: 'Klinik am Park', provider_type: 'krankenhaus' },
      { name: 'Kllnik am Pork', provider_type: null },
    ]);
    for (const { id } of providerRows) expect(uuid.safeParse(id).success).toBe(true);
    const [park, pork] = providerRows;
    expect(
      sqlite.prepare('SELECT id, provider_id, provider_name FROM invoices ORDER BY id').all(),
    ).toEqual([
      { id: 'a', provider_id: park!.id, provider_name: 'Klinik am Park' },
      { id: 'b', provider_id: park!.id, provider_name: 'Klinik am Park' },
      { id: 'c', provider_id: pork!.id, provider_name: 'Kllnik am Pork' },
    ]);
    // The status view still reads the events of the untouched invoices.
    expect(
      sqlite.prepare('SELECT DISTINCT payment, paid_on FROM invoice_current_status').all(),
    ).toEqual([{ payment: 'bezahlt', paid_on: '2026-01-12' }]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    sqlite.close();
  });

  it('runs on a database without invoices', () => {
    const sqlite = migrate([]);
    expect(sqlite.prepare('SELECT count(*) FROM providers').pluck().get()).toBe(0);
    sqlite.close();
  });
});

describe('migration 0014 — billing services', () => {
  it('creates one per account holder and links its invoices, the others stay as they are', () => {
    const sqlite = databaseBefore('0014_billing_services');
    const insert = sqlite.prepare(`
      INSERT INTO invoices
        (id, insured_person_id, invoice_date, provider_name, payee_name, total_amount, created_at)
        VALUES (?, 'ip', '2026-01-10', 'Klinik am Park', ?, 10, '2026-01-01T00:00:00Z')
    `);
    insert.run('a', 'Muster-Abrechnung GmbH');
    insert.run('b', 'Muster-Abrechnung GmbH');
    insert.run('c', null);
    sqlite.exec(migrationSql('0014_billing_services'));

    const services = sqlite.prepare('SELECT id, name FROM billing_services').all() as {
      id: string;
      name: string;
    }[];
    expect(services).toEqual([{ id: expect.any(String), name: 'Muster-Abrechnung GmbH' }]);
    const { id } = services[0]!;
    expect(uuid.safeParse(id).success).toBe(true);
    expect(
      sqlite.prepare('SELECT id, billing_service_id, payee_name FROM invoices ORDER BY id').all(),
    ).toEqual([
      { id: 'a', billing_service_id: id, payee_name: 'Muster-Abrechnung GmbH' },
      { id: 'b', billing_service_id: id, payee_name: 'Muster-Abrechnung GmbH' },
      { id: 'c', billing_service_id: null, payee_name: null },
    ]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    sqlite.close();
  });
});

describe('migration 0015 — tariff components', () => {
  it('turns the cover of every insured person into one component, losing nothing', () => {
    const sqlite = databaseBefore('0015_tariff_components');
    const dental = JSON.stringify(fullCover('zahnersatz'));
    sqlite.exec(`
      INSERT INTO contracts (id, policyholder_id, insurer_name, type, start_date, created_at)
        VALUES ('z', 'p', 'Y', 'zusatztarif', '2021-04-01', '2026-01-01T00:00:00Z');
      INSERT INTO persons (id, name, created_at) VALUES ('q', 'Lea', '2026-01-01T00:00:00Z');
      UPDATE insured_persons SET kvnr = 'A123456780', notes = 'Notiz' WHERE id = 'ip';
      INSERT INTO insured_persons
        (id, contract_id, person_id, tariff_name, monthly_premium, self_retention,
         included_benefits, start_date, created_at)
        VALUES
        ('zp', 'z', 'p', 'Zahn Plus', 32.4, 50, '${dental}', '2022-01-01', '2026-01-01T00:00:00Z'),
        ('zq', 'z', 'q', NULL, 0, 0, NULL, NULL, '2026-01-01T00:00:00Z');
      INSERT INTO invoices
        (id, insured_person_id, invoice_date, provider_name, total_amount, created_at)
        VALUES ('a', 'ip', '2026-01-10', 'Klinik am Park', 10, '2026-01-01T00:00:00Z');
    `);
    sqlite.exec(migrationSql('0015_tariff_components'));

    const rows = sqlite
      .prepare('SELECT * FROM tariff_components ORDER BY insured_person_id')
      .all() as Record<string, unknown>[];
    expect(
      rows.map((row) => ({
        ...row,
        premiums: JSON.parse(row.premiums as string),
        included_benefits: JSON.parse((row.included_benefits as string) ?? 'null'),
      })),
    ).toMatchObject([
      {
        insured_person_id: 'ip',
        kind: 'kranken',
        tariff_name: null,
        self_retention: 0,
        bre_relevant: 1,
        included_benefits: null,
        // Without a start of its own the cover began with the contract.
        premiums: premium(100),
      },
      {
        insured_person_id: 'zp',
        kind: 'zahn',
        tariff_name: 'Zahn Plus',
        self_retention: 50,
        start_date: null,
        included_benefits: fullCover('zahnersatz'),
        premiums: premium(32.4, '2022-01-01'),
      },
      { insured_person_id: 'zq', kind: 'sonstiges', premiums: premium(0, '2021-04-01') },
    ]);
    for (const { id } of rows) expect(uuid.safeParse(id).success).toBe(true);
    expect(sqlite.prepare("SELECT * FROM insured_persons WHERE id = 'ip'").get()).toEqual({
      id: 'ip',
      contract_id: 'c',
      person_id: 'p',
      kvnr: 'A123456780',
      bre_structure: null,
      start_date: null,
      end_date: null,
      notes: 'Notiz',
      created_at: '2026-01-01T00:00:00Z',
    });
    expect(sqlite.prepare('SELECT count(*) FROM invoices').pluck().get()).toBe(1);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    sqlite.close();
  });
});

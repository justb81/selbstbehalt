// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for /api/stats (#13). A fresh in-memory database is seeded
// with invoices, submissions and BRE periods spanning several years, then the
// year roll-up and the BRE history are asserted against the known totals.

import { breLadder, fullCover, premium } from '@selbstbehalt/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { brePeriods, invoicePositions, invoices, tariffComponents } from '../db/schema.js';
import { seedComponent, seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let insuredPersonId: string;

/** Drives one lifecycle step of an invoice through its real endpoint. */
async function step(method: 'POST' | 'PUT', invoiceId: string, action: string, body: object) {
  const res = await ctx.json(method, `/api/invoices/${invoiceId}/${action}`, body);
  expect(res.ok, `${action} → ${res.status}`).toBe(true);
}

const markReviewed = (invoiceId: string) =>
  step('POST', invoiceId, 'review', { status: 'geprüft' });

/** geprüft → bezahlt → eingereicht → erstattet; the positions carry the refunds. */
async function markReimbursed(invoiceId: string, refundDate?: string) {
  await markReviewed(invoiceId);
  await step('POST', invoiceId, 'payment', { status: 'bezahlt' });
  await step('POST', invoiceId, 'submit', { submitted_via: 'app' });
  await step('PUT', invoiceId, 'refund', { positions: [], refund_date: refundDate });
}

beforeEach(async () => {
  // Three-tier ladder (1/2/3 years → 1/2/3 premiums) at a €200 premium.
  ({ insuredPersonId } = seedInsured(ctx.db, {
    insured: { bre_structure: breLadder('2024-01-01') },
  }));
  const db = ctx.db;

  // Invoices: two in 2025, two in 2026 (one with a NULL eligible amount).
  const inv2025a = db
    .insert(invoices)
    .values({
      insured_person_id: insuredPersonId,
      invoice_date: '2025-03-01',
      provider_name: 'Dr. A',
      total_amount: 100,
      eligible_amount: 80,
    })
    .returning()
    .get();
  db.insert(invoices)
    .values({
      insured_person_id: insuredPersonId,
      invoice_date: '2025-07-01',
      provider_name: 'Dr. B',
      total_amount: 200,
      eligible_amount: 150,
    })
    .run();
  const inv2026c = db
    .insert(invoices)
    .values({
      insured_person_id: insuredPersonId,
      invoice_date: '2026-02-01',
      provider_name: 'Dr. C',
      total_amount: 300,
      eligible_amount: 250,
    })
    .returning()
    .get();
  db.insert(invoices)
    .values({
      insured_person_id: insuredPersonId,
      invoice_date: '2026-09-01',
      provider_name: 'Dr. D',
      total_amount: 120,
      // eligibleAmount omitted (NULL) — must COALESCE to 0 in the sum.
    })
    .run();

  // Positions with per-position refund amounts (source of truth).
  db.insert(invoicePositions)
    .values({
      invoice_id: inv2025a.id,
      goae_number: '0001',
      treatment_date: '2025-03-01',
      multiplier: 1,
      base_amount: 100,
      charged_amount: 100,
      refund_amount: 80,
    })
    .run();
  db.insert(invoicePositions)
    .values({
      invoice_id: inv2026c.id,
      goae_number: '0001',
      treatment_date: '2026-02-01',
      multiplier: 1,
      base_amount: 300,
      charged_amount: 300,
      refund_amount: 250,
    })
    .run();

  // The submissions carry the refund_date; per-position refund_amount is the source of truth.
  await markReimbursed(inv2025a.id, '2025-04-01');
  await markReimbursed(inv2026c.id, '2026-03-15');

  // BRE ladder progression across three years.
  db.insert(brePeriods)
    .values([
      { insured_person_id: insuredPersonId, year: 2024, streak_years: 0, bre_amount: 0 },
      { insured_person_id: insuredPersonId, year: 2025, streak_years: 1, bre_amount: 200 },
      { insured_person_id: insuredPersonId, year: 2026, streak_years: 2, bre_amount: 400 },
    ])
    .run();
});

describe('GET /api/stats/year/:year', () => {
  it('aggregates the 2026 totals (costs, refunds, BRE)', async () => {
    const res = await ctx.app.request('/api/stats/year/2026');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      year: 2026,
      invoice_count: 2,
      total_amount: 420,
      eligible_amount: 250, // Dr. D's NULL eligible coalesces to 0
      self_paid_amount: 50,
      refund_amount: 250,
      bre_amount: 400,
    });
  });

  it('aggregates a different year independently', async () => {
    const res = await ctx.app.request('/api/stats/year/2025');
    expect(await res.json()).toEqual({
      year: 2025,
      invoice_count: 2,
      total_amount: 300,
      eligible_amount: 230,
      self_paid_amount: 20, // Dr. B carries no positions
      refund_amount: 80,
      bre_amount: 200,
    });
  });

  it('counts as refund only what was paid out after the Selbstbehalt', async () => {
    ctx.db.update(tariffComponents).set({ self_retention: 100 }).run();

    // 2025: anerkannt 80 € < 100 € Selbstbehalt — nothing was transferred.
    expect(await (await ctx.app.request('/api/stats/year/2025')).json()).toMatchObject({
      self_paid_amount: 100,
      refund_amount: 0,
    });
    // 2026: anerkannt 250 €, 100 € of it credited against the Selbstbehalt.
    expect(await (await ctx.app.request('/api/stats/year/2026')).json()).toMatchObject({
      self_paid_amount: 150,
      refund_amount: 150,
    });
  });

  it('returns zeroed sums for a year with no data', async () => {
    const res = await ctx.app.request('/api/stats/year/2099');
    expect(await res.json()).toEqual({
      year: 2099,
      invoice_count: 0,
      total_amount: 0,
      eligible_amount: 0,
      self_paid_amount: 0,
      refund_amount: 0,
      bre_amount: 0,
    });
  });

  it('rejects a non-numeric year with 400', async () => {
    const res = await ctx.app.request('/api/stats/year/abcd');
    expect(res.status).toBe(400);
    expect((await res.json()).error.status).toBe(400);
  });
});

describe('GET /api/stats/bre/:insuredPersonId', () => {
  /** A further insured person on a Zusatztarif of their own. */
  const makeInsured = (name: string, insurerName: string) =>
    seedInsured(ctx.db, {
      person: { name },
      contract: { insurer_name: insurerName, type: 'zusatztarif' },
    }).insuredPersonId;

  it('returns the ladder progression with helper-computed projections', async () => {
    const res = await ctx.app.request(`/api/stats/bre/${insuredPersonId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      insured_person_id: insuredPersonId,
      years: [
        // streak 0 still aims at the first level (1 × €200)
        { year: 2024, streak_years: 0, bre_amount: 0, projected_bre: 200 },
        // 1 year → first level (1 × €200)
        { year: 2025, streak_years: 1, bre_amount: 200, projected_bre: 200 },
        // 2 years → second level (2 × €200)
        { year: 2026, streak_years: 2, bre_amount: 400, projected_bre: 400 },
      ],
    });
  });

  it('projects each year from the premium of the components that count', async () => {
    ctx.db
      .update(tariffComponents)
      .set({
        premiums: [
          { valid_from: '2020-01-01', monthly_premium: 200 },
          { valid_from: '2026-01-01', monthly_premium: 230 },
        ],
      })
      .run();
    seedComponent(ctx.db, insuredPersonId, { kind: 'zahn', premiums: premium(20) });
    seedComponent(ctx.db, insuredPersonId, {
      kind: 'pflege',
      bre_relevant: false,
      premiums: premium(50),
    });

    const body = await (await ctx.app.request(`/api/stats/bre/${insuredPersonId}`)).json();
    expect(body.years.map((y: { projected_bre: number }) => y.projected_bre)).toEqual([
      220, 220, 500,
    ]);
  });

  it('falls back to the stored projection when the insured person has no bre_structure', async () => {
    const db = ctx.db;
    const bareId = makeInsured('Max', 'Allianz');
    db.insert(brePeriods)
      .values([
        {
          insured_person_id: bareId,
          year: 2025,
          streak_years: 1,
          bre_amount: 0,
          projected_bre: 99,
        },
        { insured_person_id: bareId, year: 2026, streak_years: 2, bre_amount: 0 },
      ])
      .run();

    const res = await ctx.app.request(`/api/stats/bre/${bareId}`);
    const body = await res.json();
    expect(body.years).toEqual([
      { year: 2025, streak_years: 1, bre_amount: 0, projected_bre: 99 },
      { year: 2026, streak_years: 2, bre_amount: 0, projected_bre: null },
    ]);
  });

  it('returns an empty history for an insured person without BRE periods', async () => {
    const freshId = makeInsured('Lea', 'Barmenia');
    const res = await ctx.app.request(`/api/stats/bre/${freshId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ insured_person_id: freshId, years: [] });
  });

  it('returns 404 for an unknown insured person', async () => {
    const res = await ctx.app.request(`/api/stats/bre/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});

describe('GET /api/stats/positions/:insuredPersonId', () => {
  it('rolls positions up by Leistungsjahr per the §8.5.1 status rule', async () => {
    const db = ctx.db;

    // 'geprüft': contributes eligible_amount (estimate), not refund_amount.
    const invGepruft = db
      .insert(invoices)
      .values({
        insured_person_id: insuredPersonId,
        invoice_date: '2026-05-01',
        provider_name: 'Dr. E',
        total_amount: 50,
      })
      .returning()
      .get();
    await markReviewed(invGepruft.id);
    db.insert(invoicePositions)
      .values({
        invoice_id: invGepruft.id,
        goae_number: '0002',
        treatment_date: '2026-05-01',
        multiplier: 1,
        base_amount: 50,
        charged_amount: 50,
        eligible_amount: 40,
      })
      .run();

    // 'neu' must be ignored entirely, even though it carries a position.
    const invNeu = db
      .insert(invoices)
      .values({
        insured_person_id: insuredPersonId,
        invoice_date: '2026-08-01',
        provider_name: 'Dr. F',
        total_amount: 999,
      })
      .returning()
      .get();
    db.insert(invoicePositions)
      .values({
        invoice_id: invNeu.id,
        goae_number: '0003',
        treatment_date: '2026-08-01',
        multiplier: 1,
        base_amount: 999,
        charged_amount: 999,
        eligible_amount: 999,
      })
      .run();

    const res = await ctx.app.request(`/api/stats/positions/${insuredPersonId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      insured_person_id: insuredPersonId,
      years: [
        // From the outer beforeEach: inv2025a ('erstattet'), charged 100 / refund 80.
        { year: 2025, charged_amount: 100, eligible_amount: 0, refund_amount: 80 },
        // inv2026c ('erstattet', charged 300 / refund 250) + the 'geprüft' position above;
        // the 'neu' invoice's 999 never enters the sum.
        { year: 2026, charged_amount: 350, eligible_amount: 40, refund_amount: 250 },
      ],
    });
  });

  it('returns an empty roll-up for an insured person without positions', async () => {
    const { insuredPersonId: freshId } = seedInsured(ctx.db, {
      person: { name: 'Lea' },
      contract: { insurer_name: 'Barmenia', type: 'zusatztarif' },
    });

    const res = await ctx.app.request(`/api/stats/positions/${freshId}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ insured_person_id: freshId, years: [] });
  });

  it('returns 404 for an unknown insured person', async () => {
    const res = await ctx.app.request(`/api/stats/positions/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});

describe('GET /api/stats/reductions', () => {
  beforeEach(async () => {
    const db = ctx.db;
    const { insuredPersonId: insuredA } = seedInsured(db, {
      person: { name: 'Person A' },
      cover: { tariff_name: 'Komfort' },
    });
    const { insuredPersonId: insuredB } = seedInsured(db, {
      person: { name: 'Person B' },
      contract: { insurer_name: 'Allianz' },
      cover: { tariff_name: 'Basis' },
    });

    const invA = db
      .insert(invoices)
      .values({
        insured_person_id: insuredA,
        invoice_date: '2026-02-01',
        provider_name: 'Dr. Kürzung',
        provider_type: 'arzt',
        total_amount: 180,
      })
      .returning()
      .get();
    db.insert(invoicePositions)
      .values([
        {
          invoice_id: invA.id,
          goae_number: '5',
          treatment_date: '2026-02-01',
          multiplier: 2.3,
          base_amount: 100,
          charged_amount: 100,
          eligible_amount: 100,
          refund_amount: 80,
        },
        {
          // A rejection: refund_amount = 0 while eligible_amount > 0.
          invoice_id: invA.id,
          goae_number: '5',
          treatment_date: '2026-02-01',
          multiplier: 2.3,
          base_amount: 50,
          charged_amount: 50,
          eligible_amount: 50,
          refund_amount: 0,
        },
        {
          // Still open: refund_amount is null, not 0 — must not count as a rejection.
          invoice_id: invA.id,
          goae_number: '6',
          treatment_date: '2026-02-01',
          multiplier: 1,
          base_amount: 30,
          charged_amount: 30,
          eligible_amount: 30,
        },
      ])
      .run();

    await markReimbursed(invA.id);

    const invB = db
      .insert(invoices)
      .values({
        insured_person_id: insuredB,
        invoice_date: '2026-03-01',
        provider_name: 'Dr. Andere',
        provider_type: 'zahnarzt',
        total_amount: 200,
      })
      .returning()
      .get();
    db.insert(invoicePositions)
      .values({
        invoice_id: invB.id,
        goae_number: '5',
        treatment_date: '2026-03-01',
        multiplier: 1,
        base_amount: 200,
        charged_amount: 200,
        eligible_amount: 200,
        refund_amount: 200,
      })
      .run();

    await markReimbursed(invB.id);

    // A non-'erstattet' invoice must never contribute, even with matching data.
    const invGepruft = db
      .insert(invoices)
      .values({
        insured_person_id: insuredA,
        invoice_date: '2026-04-01',
        provider_name: 'Dr. Kürzung',
        provider_type: 'arzt',
        total_amount: 40,
      })
      .returning()
      .get();
    await markReviewed(invGepruft.id);
    db.insert(invoicePositions)
      .values({
        invoice_id: invGepruft.id,
        goae_number: '5',
        treatment_date: '2026-04-01',
        multiplier: 1,
        base_amount: 40,
        charged_amount: 40,
        eligible_amount: 40,
      })
      .run();
  });

  it('credits a position to the tariff of the component that covers its area', async () => {
    const { insuredPersonId: personId } = seedInsured(ctx.db, {
      person: { name: 'Person C' },
      cover: { tariff_name: 'Ambulant C' },
    });
    seedComponent(ctx.db, personId, {
      kind: 'zahn',
      tariff_name: 'Zahn C',
      included_benefits: fullCover('zahnbehandlung', 'zahnersatz'),
    });
    const { id } = ctx.db
      .insert(invoices)
      .values({
        insured_person_id: personId,
        invoice_date: '2026-05-01',
        provider_name: 'Dr. Zahn',
        total_amount: 60,
      })
      .returning()
      .get();
    const line = { invoice_id: id, goae_number: '1', treatment_date: '2026-05-01', multiplier: 1 };
    ctx.db
      .insert(invoicePositions)
      .values(
        (['zahnbehandlung', 'zahnersatz', null] as const).map((benefit_category, i) => ({
          ...line,
          base_amount: 20,
          charged_amount: 20,
          eligible_amount: 20,
          refund_amount: 10 + i,
          benefit_category,
        })),
      )
      .run();
    await markReimbursed(id);

    const body = await (await ctx.app.request('/api/stats/reductions?group_by=tariff')).json();
    const refundOf = (tariff: string) =>
      body.groups.find((g: { group: string | null }) => g.group === tariff)?.refund_amount;
    expect(refundOf('Zahn C')).toBe(21);
    expect(refundOf('Ambulant C')).toBe(12);
  });

  it('groups the Kürzungs-Roll-up by tariff', async () => {
    const res = await ctx.app.request('/api/stats/reductions?group_by=tariff');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.group_by).toBe('tariff');
    const byGroup = Object.fromEntries(
      (body.groups as { group: string | null }[]).map((g) => [g.group, g]),
    );
    expect(byGroup.Komfort).toEqual({
      group: 'Komfort',
      eligible_amount: 150,
      refund_amount: 80,
      reduction_amount: 70,
      rejection_count: 1,
      rejection_amount: 50,
      open_count: 1,
    });
    expect(byGroup.Basis).toEqual({
      group: 'Basis',
      eligible_amount: 200,
      refund_amount: 200,
      reduction_amount: 0,
      rejection_count: 0,
      rejection_amount: 0,
      open_count: 0,
    });
  });

  it('groups by provider_type', async () => {
    const res = await ctx.app.request('/api/stats/reductions?group_by=provider_type');
    const body = await res.json();
    const byGroup = Object.fromEntries(
      (body.groups as { group: string | null }[]).map((g) => [g.group, g]),
    );
    expect(byGroup.arzt).toMatchObject({ eligible_amount: 150, refund_amount: 80, open_count: 1 });
    expect(byGroup.zahnarzt).toMatchObject({ eligible_amount: 200, refund_amount: 200 });
  });

  it('groups by goae_number, combining positions across insured persons', async () => {
    const res = await ctx.app.request('/api/stats/reductions?group_by=goae_number');
    const body = await res.json();
    const byGroup = Object.fromEntries(
      (body.groups as { group: string | null }[]).map((g) => [g.group, g]),
    );
    expect(byGroup['5']).toEqual({
      group: '5',
      eligible_amount: 350,
      refund_amount: 280,
      reduction_amount: 70,
      rejection_count: 1,
      rejection_amount: 50,
      open_count: 0,
    });
    expect(byGroup['6']).toEqual({
      group: '6',
      eligible_amount: 0,
      refund_amount: 0,
      reduction_amount: 0,
      rejection_count: 0,
      rejection_amount: 0,
      open_count: 1,
    });
  });

  it('rejects an unknown group_by dimension with 400', async () => {
    const res = await ctx.app.request('/api/stats/reductions?group_by=nope');
    expect(res.status).toBe(400);
  });

  it('rejects a missing group_by dimension with 400', async () => {
    const res = await ctx.app.request('/api/stats/reductions');
    expect(res.status).toBe(400);
  });
});

describe('GET /api/stats/validations', () => {
  it('returns empty roll-ups when nothing is flagged or categorised', async () => {
    const res = await ctx.app.request('/api/stats/validations');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ flags: [], multiplier_distribution: [] });
  });

  it('categorises flagged positions by flag_reason and computes the multiplier distribution', async () => {
    const db = ctx.db;
    const inv = db
      .insert(invoices)
      .values({
        insured_person_id: insuredPersonId,
        invoice_date: '2026-05-01',
        provider_name: 'Dr. Prüf',
        total_amount: 0,
      })
      .returning()
      .get();

    const flagged = [
      {
        goae_number: '1',
        flag_reason: 'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOÄ).',
        charged_amount: 100,
      },
      {
        goae_number: '5',
        flag_reason:
          'Position 5 ist nur mit festem Gebührensatz (1) berechnungsfähig, abgerechnet wurde Faktor 1,5.',
        charged_amount: 60,
      },
      {
        goae_number: '2',
        flag_reason: 'Die Ziffern 2 und 3 sind nicht nebeneinander berechnungsfähig.',
        charged_amount: 50,
      },
      {
        goae_number: '4',
        flag_reason:
          'Die Ziffer 4 ist ein Zuschlag und nur zusammen mit einer der Basisleistungen 1 berechnungsfähig.',
        charged_amount: 20,
      },
      {
        goae_number: '6',
        flag_reason:
          'Die Ziffer 6 ist Bestandteil der Leistung nach 1 und nicht separat berechnungsfähig.',
        charged_amount: 10,
      },
      {
        goae_number: '7',
        flag_reason:
          'Der Höchstwert von 100,00 € (1,0-fach) für die Nummern 7, 8 ist überschritten (Summe: 150,00 €).',
        charged_amount: 150,
      },
      {
        goae_number: '9',
        flag_reason: 'Die Ziffer 9 ist höchstens 1× je Sitzung berechnungsfähig, abgerechnet 2×.',
        charged_amount: 40,
      },
      {
        goae_number: '10',
        flag_reason: 'Die Ziffer 10 setzt eine Mindestdauer von 10 Minuten voraus (angegeben: 5).',
        charged_amount: 30,
      },
      {
        goae_number: '11',
        flag_reason:
          'Die Ziffer 11 ist nur bis zum vollendeten 18. Lebensjahr berechnungsfähig (Patientenalter: 30).',
        charged_amount: 25,
      },
      {
        goae_number: '1256',
        flag_reason: 'Betrag 18,41 € passt nicht zur Ziffer: 5,83 € × 2,3 ergeben 13,41 €.',
        charged_amount: 18.41,
      },
      {
        goae_number: '12',
        flag_reason: 'Ziffer 12 ist in der GOÄ-Tabelle nicht bekannt.',
        charged_amount: 15,
      },
      {
        goae_number: '',
        flag_reason:
          'Keine GOÄ-Ziffer erkannt (OCR) – bitte Position manuell prüfen und Ziffer ergänzen.',
        charged_amount: 5,
      },
      {
        goae_number: '13',
        flag_reason: 'Unbekannter Sonderfall, manuell prüfen.',
        charged_amount: 8,
      },
    ];

    for (const f of flagged) {
      db.insert(invoicePositions)
        .values({
          invoice_id: inv.id,
          goae_number: f.goae_number,
          treatment_date: '2026-05-01',
          multiplier: 1,
          base_amount: f.charged_amount,
          charged_amount: f.charged_amount,
          is_valid: false,
          flag_reason: f.flag_reason,
        })
        .run();
    }

    // A valid position must not appear in the flags roll-up.
    db.insert(invoicePositions)
      .values({
        invoice_id: inv.id,
        goae_number: '99',
        treatment_date: '2026-05-01',
        multiplier: 1,
        base_amount: 10,
        charged_amount: 10,
        is_valid: true,
      })
      .run();

    // Multiplier distribution is computed independently of is_valid.
    db.insert(invoicePositions)
      .values([
        {
          invoice_id: inv.id,
          goae_number: '20',
          treatment_date: '2026-05-01',
          multiplier: 1,
          base_amount: 10,
          charged_amount: 10,
          goae_category: 'GOÄ',
        },
        {
          invoice_id: inv.id,
          goae_number: '21',
          treatment_date: '2026-05-01',
          multiplier: 2.3,
          base_amount: 10,
          charged_amount: 23,
          goae_category: 'GOÄ',
        },
        {
          invoice_id: inv.id,
          goae_number: '22',
          treatment_date: '2026-05-01',
          multiplier: 1.5,
          base_amount: 10,
          charged_amount: 15,
          goae_category: 'GOZ',
        },
        {
          // No goae_category — must be excluded from the distribution.
          invoice_id: inv.id,
          goae_number: '23',
          treatment_date: '2026-05-01',
          multiplier: 5,
          base_amount: 10,
          charged_amount: 50,
        },
      ])
      .run();

    const res = await ctx.app.request('/api/stats/validations');
    expect(res.status).toBe(200);
    const body = await res.json();

    const byCategory = Object.fromEntries(
      (body.flags as { category: string }[]).map((f) => [f.category, f]),
    );
    expect(byCategory.steigerungsfaktor).toEqual({
      category: 'steigerungsfaktor',
      count: 2,
      charged_amount: 160,
    });
    expect(byCategory.ausschluss).toEqual({ category: 'ausschluss', count: 1, charged_amount: 50 });
    expect(byCategory.erfordert).toEqual({ category: 'erfordert', count: 1, charged_amount: 20 });
    expect(byCategory.bestandteil).toEqual({
      category: 'bestandteil',
      count: 1,
      charged_amount: 10,
    });
    expect(byCategory.hoechstwert).toEqual({
      category: 'hoechstwert',
      count: 1,
      charged_amount: 150,
    });
    expect(byCategory.frequenz).toEqual({ category: 'frequenz', count: 1, charged_amount: 40 });
    expect(byCategory.dauer).toEqual({ category: 'dauer', count: 1, charged_amount: 30 });
    expect(byCategory.alter).toEqual({ category: 'alter', count: 1, charged_amount: 25 });
    expect(byCategory.betrag).toEqual({ category: 'betrag', count: 1, charged_amount: 18.41 });
    expect(byCategory.unbekannte_ziffer).toEqual({
      category: 'unbekannte_ziffer',
      count: 2,
      charged_amount: 20,
    });
    expect(byCategory.sonstiges).toEqual({ category: 'sonstiges', count: 1, charged_amount: 8 });

    const byGoaeCategory = Object.fromEntries(
      (body.multiplier_distribution as { goae_category: string }[]).map((m) => [
        m.goae_category,
        m,
      ]),
    );
    expect(byGoaeCategory['GOÄ']).toEqual({
      goae_category: 'GOÄ',
      count: 2,
      avg_multiplier: 1.65,
      min_multiplier: 1,
      max_multiplier: 2.3,
    });
    expect(byGoaeCategory['GOZ']).toEqual({
      goae_category: 'GOZ',
      count: 1,
      avg_multiplier: 1.5,
      min_multiplier: 1.5,
      max_multiplier: 1.5,
    });
    expect(body.multiplier_distribution).toHaveLength(2);
  });
});

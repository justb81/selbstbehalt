// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for the /api/persons endpoints (§5.4) with a focus on the
// DSGVO right to erasure (Art. 17): deleting a person is the identity-root
// erasure path, so it must cascade down *both* relationships — the contracts
// they hold (policyholder_id) and the insured-person rows they occupy on any
// contract (person_id) — and leave no orphaned personal data, while touching
// nothing that belongs to other people.

import { describe, expect, it } from 'vitest';

import {
  brePeriods,
  contracts,
  insuredPersons,
  invoicePositions,
  invoiceStatusEvents,
  invoices,
  persons,
  submissions,
} from '../db/schema.js';
import { seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();

describe('/api/persons CRUD', () => {
  it('creates, reads, updates and lists a person', async () => {
    const created = await ctx.json('POST', '/api/persons', {
      name: 'Erika Mustermann',
      birth_date: '1980-05-01',
    });
    expect(created.status).toBe(201);
    const person = await created.json();
    expect(person.id).toMatch(/[0-9a-f-]{36}/);
    expect(person.name).toBe('Erika Mustermann');

    expect((await ctx.json('GET', `/api/persons/${person.id}`)).status).toBe(200);

    const updated = await ctx.json('PUT', `/api/persons/${person.id}`, {
      name: 'Erika Musterfrau',
    });
    expect((await updated.json()).name).toBe('Erika Musterfrau');

    const list = await (await ctx.json('GET', '/api/persons')).json();
    expect(list).toHaveLength(1);
  });

  it('refuses a write whose Content-Type is not application/json (415, #404)', async () => {
    // `text/plain` is one of the three types an HTML `<form>` can send, so
    // insisting on `application/json` keeps every write endpoint out of reach
    // of a form post — regardless of the CSRF middleware in front of it.
    const res = await ctx.app.request('/api/persons', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ name: 'Max Mustermann' }),
    });
    expect(res.status).toBe(415);
    expect((await res.json()).error.message).toContain('application/json');
    expect(await (await ctx.json('GET', '/api/persons')).json()).toHaveLength(0);
  });

  it('returns 404 for an unknown person on GET, PUT and DELETE', async () => {
    const path = `/api/persons/${crypto.randomUUID()}`;
    expect((await ctx.json('GET', path)).status).toBe(404);
    expect((await ctx.json('PUT', path, { name: 'X' })).status).toBe(404);
    expect((await ctx.json('DELETE', path)).status).toBe(404);
  });

  it('returns 400 for an id that is not a UUID on GET, PUT and DELETE', async () => {
    expect((await ctx.json('GET', '/api/persons/does-not-exist')).status).toBe(400);
    expect((await ctx.json('PUT', '/api/persons/does-not-exist', { name: 'X' })).status).toBe(400);
    expect((await ctx.json('DELETE', '/api/persons/does-not-exist')).status).toBe(400);
  });
});

describe('DELETE /api/persons/:id (Art. 17 erasure cascade)', () => {
  it('erases a person via both relationships and leaves no orphaned data, sparing others', async () => {
    const db = ctx.db;

    // Two people. Person A holds contract A and is also insured on person B's
    // contract B (the dual-path case). Person B holds contract B. Each is insured
    // on their own contract, and A additionally on B's.
    const { personId: personA, insuredPersonId: insuredAonA } = seedInsured(db, {
      person: { name: 'Anna A' },
    });
    const {
      personId: personB,
      contractId: contractB,
      insuredPersonId: insuredBonB,
    } = seedInsured(db, {
      person: { name: 'Ben B' },
      contract: { insurer_name: 'Allianz' },
      insured: { monthly_premium: 300 },
    });
    const insuredAonB = db
      .insert(insuredPersons)
      .values({ contract_id: contractB, person_id: personA, monthly_premium: 150 })
      .returning()
      .get().id;

    // Personal data hanging off A's insured rows: invoices (+ positions, status
    // events, submissions) and a BRE period. Plus one invoice + BRE period for B.
    const invoiceA = db
      .insert(invoices)
      .values({
        insured_person_id: insuredAonA,
        invoice_date: '2026-06-01',
        provider_name: 'Dr. Müller',
        total_amount: 85,
      })
      .returning()
      .get().id;
    db.insert(invoicePositions)
      .values({
        invoice_id: invoiceA,
        goae_number: '1',
        treatment_date: '2026-06-01',
        multiplier: 2.3,
        base_amount: 4.66,
        charged_amount: 10.72,
      })
      .run();
    db.insert(invoiceStatusEvents)
      .values({ invoice_id: invoiceA, track: 'review', status: 'neu' })
      .run();
    db.insert(submissions).values({ invoice_id: invoiceA, submitted_via: 'post' }).run();
    db.insert(brePeriods).values({ insured_person_id: insuredAonB, year: 2026 }).run();

    const invoiceB = db
      .insert(invoices)
      .values({
        insured_person_id: insuredBonB,
        invoice_date: '2026-06-02',
        provider_name: 'Dr. Schmidt',
        total_amount: 42,
      })
      .returning()
      .get().id;
    db.insert(brePeriods).values({ insured_person_id: insuredBonB, year: 2026 }).run();

    // Erase person A through the public DELETE route.
    expect((await ctx.json('DELETE', `/api/persons/${personA}`)).status).toBe(204);

    // Person B and their contract/insured row/invoice/BRE survive untouched.
    expect(
      db
        .select()
        .from(persons)
        .all()
        .map((p) => p.id),
    ).toEqual([personB]);
    expect(
      db
        .select()
        .from(contracts)
        .all()
        .map((c) => c.id),
    ).toEqual([contractB]);
    expect(
      db
        .select()
        .from(insuredPersons)
        .all()
        .map((i) => i.id),
    ).toEqual([insuredBonB]);
    expect(
      db
        .select()
        .from(invoices)
        .all()
        .map((i) => i.id),
    ).toEqual([invoiceB]);

    // Everything belonging to A is gone — no orphans across any child table.
    expect(db.select().from(invoicePositions).all()).toHaveLength(0);
    expect(db.select().from(invoiceStatusEvents).all()).toHaveLength(0);
    expect(db.select().from(submissions).all()).toHaveLength(0);
    // A's insured rows (on both contracts) and her BRE period are gone; only B's remains.
    expect(db.select().from(brePeriods).all()).toHaveLength(1);
    expect(
      db
        .select()
        .from(insuredPersons)
        .all()
        .some((i) => i.id === insuredAonA || i.id === insuredAonB),
    ).toBe(false);
  });
});

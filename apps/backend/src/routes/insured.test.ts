// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for the versicherte-Personen endpoints (§5.4): nested
// list/create under a contract, the item operations at /api/insured/:id, the
// bre_structure JSON round-trip, validation/404s, and the cascade on delete.

import { breLadder, fullCover, premium } from '@selbstbehalt/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { contracts, invoices, persons } from '../db/schema.js';
import { useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let personId: string;
let contractId: string;

beforeEach(() => {
  personId = ctx.db.insert(persons).values({ name: 'Erika Mustermann' }).returning().get().id;
  contractId = ctx.db
    .insert(contracts)
    .values({
      policyholder_id: personId,
      insurer_name: 'DKV',
      type: 'vollversicherung',
      start_date: '2024-01-01',
    })
    .returning()
    .get().id;
});

const HEALTH = { kind: 'kranken', premiums: premium(452.3) };
const baseInsured = () => ({ person_id: personId, kvnr: 'A123456789', components: [HEALTH] });

describe('POST /api/contracts/:id/insured', () => {
  it('adds an insured person and returns 201 with its KVNR', async () => {
    const res = await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toMatch(/[0-9a-f-]{36}/);
    expect(body.contract_id).toBe(contractId);
    expect(body.kvnr).toBe('A123456789');
    // The display name is joined from `persons` (#358).
    expect(body.person_name).toBe('Erika Mustermann');
    // DB DEFAULTs applied for what the component left out.
    expect(body.components).toMatchObject([
      { ...HEALTH, insured_person_id: body.id, self_retention: 0, bre_relevant: true },
    ]);
  });

  it('persists the bre_structure JSON and all components, the main one first', async () => {
    const dental = {
      kind: 'zahn',
      premiums: premium(32),
      included_benefits: fullCover('zahnersatz'),
    };
    const res = await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      bre_structure: breLadder('2025-01-01', 1),
      components: [dental, HEALTH],
    });
    const body = await res.json();
    expect(body.bre_structure.levels[0].bre_years).toBe(1);
    expect(body.components).toMatchObject([HEALTH, dental]);
  });

  it('rejects two components for one benefit area with 409, storing nothing', async () => {
    const dental = { ...HEALTH, included_benefits: fullCover('zahnersatz') };
    const res = await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      components: [dental, { ...dental, kind: 'zahn' }],
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain('Zahnersatz');
    expect(await (await ctx.app.request('/api/insured')).json()).toEqual([]);
  });

  it('rejects a person without any component with 400', async () => {
    const res = await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      components: [],
    });
    expect(res.status).toBe(400);
  });

  it('rejects an insured person for a non-existent contract with 400', async () => {
    const res = await ctx.json(
      'POST',
      `/api/contracts/${crypto.randomUUID()}/insured`,
      baseInsured(),
    );
    expect(res.status).toBe(400);
  });

  it('rejects an insured person referencing a non-existent person with 400', async () => {
    const res = await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      person_id: crypto.randomUUID(),
    });
    expect(res.status).toBe(400);
  });

  it('rejects the same person twice on one contract with 409', async () => {
    const first = await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    expect(first.status).toBe(201);
    const dup = await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    expect(dup.status).toBe(409);
  });

  it('rejects an unknown field with 400 (strict create schema)', async () => {
    const res = await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      kvnummer: 'A123456789', // typo for kvnr
    });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/contracts/:id/insured', () => {
  it('lists the insured persons on a contract', async () => {
    await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    const child = ctx.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      person_id: child,
      kvnr: 'A987654321',
      components: [HEALTH],
    });

    const res = await ctx.app.request(`/api/contracts/${contractId}/insured`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(2);
    expect(body.map((ip: { person_name: string }) => ip.person_name).sort()).toEqual([
      'Erika Mustermann',
      'Lena',
    ]);
  });

  it('names a person whose row carries neither tariff nor KVNR (#358)', async () => {
    const bare = ctx.db.insert(persons).values({ name: 'Noah' }).returning().get().id;
    await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
      person_id: bare,
      components: [HEALTH],
    });

    const body = await (await ctx.app.request(`/api/contracts/${contractId}/insured`)).json();
    const row = body.find((ip: { person_id: string }) => ip.person_id === bare);
    expect(row).toMatchObject({
      person_name: 'Noah',
      kvnr: null,
      components: [{ tariff_name: null }],
    });
  });
});

describe('GET /api/insured', () => {
  it('lists the insured persons across all contracts in one request (#463)', async () => {
    await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    const other = ctx.db
      .insert(contracts)
      .values({
        policyholder_id: personId,
        insurer_name: 'Debeka',
        type: 'zusatztarif',
        start_date: '2025-01-01',
      })
      .returning()
      .get().id;
    const child = ctx.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    await ctx.json('POST', `/api/contracts/${other}/insured`, {
      person_id: child,
      components: [HEALTH],
    });

    const res = await ctx.app.request('/api/insured');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(2);
    // The join is there too — the flat list is what the views name people from (#358).
    expect(body.map((ip: { person_name: string }) => ip.person_name).sort()).toEqual([
      'Erika Mustermann',
      'Lena',
    ]);
    expect(body.map((ip: { contract_id: string }) => ip.contract_id).sort()).toEqual(
      [contractId, other].sort(),
    );
  });

  it('narrows the list to one contract with ?contract_id=', async () => {
    await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    const other = ctx.db
      .insert(contracts)
      .values({
        policyholder_id: personId,
        insurer_name: 'Debeka',
        type: 'zusatztarif',
        start_date: '2025-01-01',
      })
      .returning()
      .get().id;
    const child = ctx.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    await ctx.json('POST', `/api/contracts/${other}/insured`, {
      person_id: child,
      components: [HEALTH],
    });

    const body = await (await ctx.app.request(`/api/insured?contract_id=${other}`)).json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ contract_id: other, person_name: 'Lena' });
  });

  it('returns an empty list when nobody is insured yet', async () => {
    const res = await ctx.app.request('/api/insured');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it('rejects a non-UUID contract_id with 400', async () => {
    const res = await ctx.app.request('/api/insured?contract_id=nope');
    expect(res.status).toBe(400);
  });
});

describe('GET/PUT/DELETE /api/insured/:id', () => {
  async function create() {
    return (await ctx.json('POST', `/api/contracts/${contractId}/insured`, baseInsured())).json();
  }

  it('returns a single insured person', async () => {
    const created = await create();
    const res = await ctx.app.request(`/api/insured/${created.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: created.id,
      person_name: 'Erika Mustermann',
    });
  });

  it('returns 404 for an unknown insured person', async () => {
    const res = await ctx.app.request(`/api/insured/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });

  it('updates only the supplied fields', async () => {
    const created = await create();
    const res = await ctx.json('PUT', `/api/insured/${created.id}`, {
      notes: 'neu',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ notes: 'neu', kvnr: 'A123456789', components: [HEALTH] });
    expect(body.person_name).toBe('Erika Mustermann');
  });

  it('follows the display name when the row is re-pointed at another person', async () => {
    const created = await create();
    const other = ctx.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    const res = await ctx.json('PUT', `/api/insured/${created.id}`, { person_id: other });
    expect(res.status).toBe(200);
    expect((await res.json()).person_name).toBe('Lena');
  });

  it('rejects a PUT that tries to write the joined person_name with 400', async () => {
    const created = await create();
    const res = await ctx.json('PUT', `/api/insured/${created.id}`, {
      person_name: 'Falscher Name',
    });
    expect(res.status).toBe(400);
  });

  it('rejects a PUT that collides with another (contract, person) pair with 409', async () => {
    const first = await create();
    const other = ctx.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    const second = await (
      await ctx.json('POST', `/api/contracts/${contractId}/insured`, {
        person_id: other,
        components: [HEALTH],
      })
    ).json();
    // Re-pointing `second` at `first`'s person duplicates the pair on this contract.
    const res = await ctx.json('PUT', `/api/insured/${second.id}`, { person_id: first.person_id });
    expect(res.status).toBe(409);
  });

  it('deletes an insured person (204) and cascades to its invoices', async () => {
    const created = await create();
    ctx.db
      .insert(invoices)
      .values({
        insured_person_id: created.id,
        invoice_date: '2026-06-01',
        provider_name: 'Dr. Müller',
        total_amount: 85,
      })
      .run();

    const res = await ctx.json('DELETE', `/api/insured/${created.id}`);
    expect(res.status).toBe(204);
    expect(ctx.db.select().from(invoices).all()).toHaveLength(0);
  });

  it('returns 404 when deleting an unknown insured person', async () => {
    const res = await ctx.json('DELETE', `/api/insured/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});

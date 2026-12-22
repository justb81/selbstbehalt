// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for the versicherte-Personen endpoints (§5.4): nested
// list/create under a contract, the item operations at /api/insured/:id, the
// bre_structure JSON round-trip, validation/404s, and the cascade on delete.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDb, type DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { contracts, invoices, persons } from '../db/schema.js';

let handle: DbHandle;
let app: ReturnType<typeof createApp>;
let personId: string;
let contractId: string;

beforeEach(() => {
  handle = createDb(':memory:');
  runMigrations(handle);
  app = createApp({ db: handle.db, config: loadConfig({}) });
  const db = handle.db;
  personId = db.insert(persons).values({ name: 'Erika Mustermann' }).returning().get().id;
  contractId = db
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

afterEach(() => {
  if (handle.sqlite.open) handle.sqlite.close();
});

const baseInsured = () => ({ person_id: personId, kvnr: 'A123456789', monthly_premium: 452.3 });

function json(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/contracts/:id/insured', () => {
  it('adds an insured person and returns 201 with its KVNR', async () => {
    const res = await json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toMatch(/[0-9a-f-]{36}/);
    expect(body.contract_id).toBe(contractId);
    expect(body.kvnr).toBe('A123456789');
    // The display name is joined from `persons` (#358).
    expect(body.person_name).toBe('Erika Mustermann');
    // DB DEFAULT applied for the omitted Selbstbehalt.
    expect(body.self_retention).toBe(0);
  });

  it('persists and types the bre_structure JSON', async () => {
    const res = await json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      bre_structure: {
        type: 'staffel',
        levels: [{ claim_free_years: 1, bre_years: 1, pct_of_premium: 100 }],
        current_streak_start: '2025-01-01',
      },
      included_benefits: {
        benefits: [
          { category: 'ambulant', tiers: [{ up_to: null, pct: 100 }] },
          { category: 'zahnersatz', tiers: [{ up_to: null, pct: 80 }] },
        ],
      },
    });
    const body = await res.json();
    expect(body.bre_structure.levels[0].bre_years).toBe(1);
    expect(body.included_benefits.benefits[1].tiers[0].pct).toBe(80);
  });

  it('rejects an insured person for a non-existent contract with 400', async () => {
    const res = await json('POST', `/api/contracts/${crypto.randomUUID()}/insured`, baseInsured());
    expect(res.status).toBe(400);
  });

  it('rejects an insured person referencing a non-existent person with 400', async () => {
    const res = await json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      person_id: crypto.randomUUID(),
    });
    expect(res.status).toBe(400);
  });

  it('rejects the same person twice on one contract with 409', async () => {
    const first = await json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    expect(first.status).toBe(201);
    const dup = await json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    expect(dup.status).toBe(409);
  });

  it('rejects an unknown field with 400 (strict create schema)', async () => {
    const res = await json('POST', `/api/contracts/${contractId}/insured`, {
      ...baseInsured(),
      self_retension: 600, // typo for self_retention
    });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/contracts/:id/insured', () => {
  it('lists the insured persons on a contract', async () => {
    await json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    const child = handle.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    await json('POST', `/api/contracts/${contractId}/insured`, {
      person_id: child,
      kvnr: 'A987654321',
      monthly_premium: 168.5,
    });

    const res = await app.request(`/api/contracts/${contractId}/insured`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(2);
    expect(body.map((ip: { person_name: string }) => ip.person_name).sort()).toEqual([
      'Erika Mustermann',
      'Lena',
    ]);
  });

  it('names a person whose row carries neither tariff nor KVNR (#358)', async () => {
    const bare = handle.db.insert(persons).values({ name: 'Noah' }).returning().get().id;
    await json('POST', `/api/contracts/${contractId}/insured`, {
      person_id: bare,
      monthly_premium: 120,
    });

    const body = await (await app.request(`/api/contracts/${contractId}/insured`)).json();
    const row = body.find((ip: { person_id: string }) => ip.person_id === bare);
    expect(row).toMatchObject({ person_name: 'Noah', tariff_name: null, kvnr: null });
  });
});

describe('GET /api/insured', () => {
  it('lists the insured persons across all contracts in one request (#463)', async () => {
    await json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    const other = handle.db
      .insert(contracts)
      .values({
        policyholder_id: personId,
        insurer_name: 'Debeka',
        type: 'zusatztarif',
        start_date: '2025-01-01',
      })
      .returning()
      .get().id;
    const child = handle.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    await json('POST', `/api/contracts/${other}/insured`, {
      person_id: child,
      monthly_premium: 42,
    });

    const res = await app.request('/api/insured');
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
    await json('POST', `/api/contracts/${contractId}/insured`, baseInsured());
    const other = handle.db
      .insert(contracts)
      .values({
        policyholder_id: personId,
        insurer_name: 'Debeka',
        type: 'zusatztarif',
        start_date: '2025-01-01',
      })
      .returning()
      .get().id;
    const child = handle.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    await json('POST', `/api/contracts/${other}/insured`, {
      person_id: child,
      monthly_premium: 42,
    });

    const body = await (await app.request(`/api/insured?contract_id=${other}`)).json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ contract_id: other, person_name: 'Lena' });
  });

  it('returns an empty list when nobody is insured yet', async () => {
    const res = await app.request('/api/insured');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it('rejects a non-UUID contract_id with 400', async () => {
    const res = await app.request('/api/insured?contract_id=nope');
    expect(res.status).toBe(400);
  });
});

describe('GET/PUT/DELETE /api/insured/:id', () => {
  async function create() {
    return (await json('POST', `/api/contracts/${contractId}/insured`, baseInsured())).json();
  }

  it('returns a single insured person', async () => {
    const created = await create();
    const res = await app.request(`/api/insured/${created.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: created.id,
      person_name: 'Erika Mustermann',
    });
  });

  it('returns 404 for an unknown insured person', async () => {
    const res = await app.request(`/api/insured/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });

  it('updates only the supplied fields', async () => {
    const created = await create();
    const res = await json('PUT', `/api/insured/${created.id}`, {
      monthly_premium: 500,
      self_retention: 600,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.monthly_premium).toBe(500);
    expect(body.self_retention).toBe(600);
    expect(body.kvnr).toBe('A123456789');
    expect(body.person_name).toBe('Erika Mustermann');
  });

  it('follows the display name when the row is re-pointed at another person', async () => {
    const created = await create();
    const other = handle.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    const res = await json('PUT', `/api/insured/${created.id}`, { person_id: other });
    expect(res.status).toBe(200);
    expect((await res.json()).person_name).toBe('Lena');
  });

  it('rejects a PUT that tries to write the joined person_name with 400', async () => {
    const created = await create();
    const res = await json('PUT', `/api/insured/${created.id}`, { person_name: 'Falscher Name' });
    expect(res.status).toBe(400);
  });

  it('rejects a PUT that collides with another (contract, person) pair with 409', async () => {
    const first = await create();
    const other = handle.db.insert(persons).values({ name: 'Lena' }).returning().get().id;
    const second = await (
      await json('POST', `/api/contracts/${contractId}/insured`, {
        person_id: other,
        monthly_premium: 100,
      })
    ).json();
    // Re-pointing `second` at `first`'s person duplicates the pair on this contract.
    const res = await json('PUT', `/api/insured/${second.id}`, { person_id: first.person_id });
    expect(res.status).toBe(409);
  });

  it('deletes an insured person (204) and cascades to its invoices', async () => {
    const created = await create();
    handle.db
      .insert(invoices)
      .values({
        insured_person_id: created.id,
        invoice_date: '2026-06-01',
        provider_name: 'Dr. Müller',
        total_amount: 85,
      })
      .run();

    const res = await json('DELETE', `/api/insured/${created.id}`);
    expect(res.status).toBe(204);
    expect(handle.db.select().from(invoices).all()).toHaveLength(0);
  });

  it('returns 404 when deleting an unknown insured person', async () => {
    const res = await json('DELETE', `/api/insured/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});

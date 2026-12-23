// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for the Tarifbausteine (§5.4): adding, changing and deleting one, and
// the yearly change of all premiums of a contract.

import { fullCover, premium } from '@selbstbehalt/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { seedComponent, seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let seeded: ReturnType<typeof seedInsured>;

beforeEach(() => {
  seeded = seedInsured(ctx.db, { cover: { included_benefits: fullCover('ambulant') } });
});

const DENTAL = { kind: 'zahn', premiums: premium(32), included_benefits: fullCover('zahnersatz') };

const add = (body: object, insuredPersonId = seeded.insuredPersonId) =>
  ctx.json('POST', `/api/insured/${insuredPersonId}/components`, body);
const update = (id: string, body: object) => ctx.json('PUT', `/api/tariff-components/${id}`, body);
const read = async () => (await ctx.app.request(`/api/insured/${seeded.insuredPersonId}`)).json();

describe('POST /api/insured/:id/components', () => {
  it('adds a component with the defaults of the database', async () => {
    const res = await add(DENTAL);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({
      ...DENTAL,
      insured_person_id: seeded.insuredPersonId,
      self_retention: 0,
      bre_relevant: true,
    });
    expect((await read()).components.map((c: { id: string }) => c.id)).toEqual([
      seeded.componentId,
      body.id,
    ]);
  });

  it('refuses a benefit area another component already covers', async () => {
    const res = await add({ ...DENTAL, included_benefits: fullCover('zahnersatz', 'ambulant') });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain('Ambulant');
  });

  it('returns 404 for an unknown insured person', async () => {
    expect((await add(DENTAL, crypto.randomUUID())).status).toBe(404);
  });
});

describe('PUT /api/tariff-components/:id', () => {
  it('changes only the supplied fields', async () => {
    const res = await update(seeded.componentId, { tariff_name: 'Komfort', self_retention: 600 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      tariff_name: 'Komfort',
      self_retention: 600,
      premiums: premium(200),
      included_benefits: fullCover('ambulant'),
    });
  });

  it('accepts its own benefit areas again, but not those of another one', async () => {
    const own = { included_benefits: fullCover('ambulant', 'stationaer') };
    expect((await update(seeded.componentId, own)).status).toBe(200);
    await add(DENTAL);
    const taken = { included_benefits: fullCover('zahnersatz') };
    expect((await update(seeded.componentId, taken)).status).toBe(409);
  });

  it('leaves the component alone on an empty change', async () => {
    const res = await update(seeded.componentId, {});
    expect(await res.json()).toMatchObject({ id: seeded.componentId, premiums: premium(200) });
  });

  it('refuses an empty premium history and an unknown component', async () => {
    expect((await update(seeded.componentId, { premiums: [] })).status).toBe(400);
    expect((await update(crypto.randomUUID(), {})).status).toBe(404);
  });
});

describe('DELETE /api/tariff-components/:id', () => {
  const remove = (id: string) =>
    ctx.app.request(`/api/tariff-components/${id}`, { method: 'DELETE' });

  it('deletes a component but never the last one', async () => {
    const { id } = await (await add(DENTAL)).json();
    expect((await remove(id)).status).toBe(204);
    expect((await remove(seeded.componentId)).status).toBe(409);
    expect((await read()).components).toHaveLength(1);
    expect((await remove(id)).status).toBe(404);
  });
});

describe('PUT /api/contracts/:id/premiums', () => {
  const setPremiums = (body: object, contractId = seeded.contractId) =>
    ctx.json('PUT', `/api/contracts/${contractId}/premiums`, body);
  const history = async () =>
    (await read()).components.map((c: { premiums: unknown }) => c.premiums);

  it('adds the new premiums, keeps the old ones and corrects an entry of the same day', async () => {
    const dental = seedComponent(ctx.db, seeded.insuredPersonId, {
      kind: 'zahn',
      premiums: premium(32),
    });
    const res = await setPremiums({
      valid_from: '2027-01-01',
      premiums: [
        { component_id: seeded.componentId, monthly_premium: 215 },
        { component_id: dental, monthly_premium: 34 },
      ],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([await read()]);
    expect(await history()).toEqual([
      [...premium(200), ...premium(215, '2027-01-01')],
      [...premium(32), ...premium(34, '2027-01-01')],
    ]);

    await setPremiums({
      valid_from: '2027-01-01',
      premiums: [{ component_id: seeded.componentId, monthly_premium: 216 }],
    });
    // An entry before the others is sorted in.
    await setPremiums({
      valid_from: '2019-01-01',
      premiums: [{ component_id: dental, monthly_premium: 30 }],
    });
    expect(await history()).toEqual([
      [...premium(200), ...premium(216, '2027-01-01')],
      [...premium(30, '2019-01-01'), ...premium(32), ...premium(34, '2027-01-01')],
    ]);
  });

  it('changes nothing when one component belongs to another contract', async () => {
    const other = seedInsured(ctx.db, { person: { name: 'Max' } });
    const res = await setPremiums({
      valid_from: '2027-01-01',
      premiums: [
        { component_id: seeded.componentId, monthly_premium: 215 },
        { component_id: other.componentId, monthly_premium: 34 },
      ],
    });
    expect(res.status).toBe(400);
    expect(await history()).toEqual([premium(200)]);
  });

  it('returns 404 for an unknown contract', async () => {
    const body = {
      valid_from: '2027-01-01',
      premiums: [{ component_id: seeded.componentId, monthly_premium: 215 }],
    };
    expect((await setPremiums(body, crypto.randomUUID())).status).toBe(404);
  });
});

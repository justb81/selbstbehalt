// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Practices (issue #361): they come into being with an invoice, follow its corrections and
// remember how they were misread.

import type { InvoiceWithPositions, Provider } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { invoices } from '../db/schema.js';
import { seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let insuredPersonId: string;

beforeEach(() => {
  ({ insuredPersonId } = seedInsured(ctx.db));
});

async function send<T>(method: string, path: string, body?: unknown, status = 200): Promise<T> {
  const res = await ctx.json(method, path, body);
  expect(res.status, await res.clone().text()).toBe(status);
  return (status === 204 ? undefined : await res.json()) as T;
}

const capture = (provider_name: string, extra: Record<string, unknown> = {}) =>
  send<InvoiceWithPositions>(
    'POST',
    '/api/invoices',
    {
      insured_person_id: insuredPersonId,
      invoice_date: '2026-03-15',
      provider_name,
      total_amount: 100,
      ...extra,
    },
    201,
  );
const change = (id: string, body: Record<string, unknown>, status = 200) =>
  send<InvoiceWithPositions>('PUT', `/api/invoices/${id}`, body, status);
const list = () => send<Provider[]>('GET', '/api/providers');
const names = async () => (await list()).map((provider) => provider.name);

describe('an invoice and its practice', () => {
  it('creates the practice of a new name with the kind the invoice states', async () => {
    const invoice = await capture(' Klinik am Park ', { provider_type: 'krankenhaus' });
    expect(invoice.provider_name).toBe('Klinik am Park');
    expect(await list()).toEqual([
      {
        id: invoice.provider_id,
        name: 'Klinik am Park',
        provider_type: 'krankenhaus',
        phone: null,
        email: null,
        notes: null,
        aliases: [],
        invoice_count: 1,
        created_at: expect.any(String),
      },
    ]);
  });

  it('finds a known practice however its name is typed, and keeps its spelling', async () => {
    const first = await capture('Dr. med. Müller');
    const second = await capture('DR.MED. MUELLER');
    expect(second.provider_id).toBe(first.provider_id);
    expect(second.provider_name).toBe('Dr. med. Müller');
    expect((await list())[0]?.invoice_count).toBe(2);
  });

  it('keeps names apart that only look alike', async () => {
    await capture('Dr. Meier');
    await capture('Dr. Maier');
    expect(await names()).toEqual(['Dr. Maier', 'Dr. Meier']);
  });

  it('recognises a spelling it was taught', async () => {
    const first = await capture('Klinik am Park', { provider_alias: 'Kllnik am Pork' });
    const second = await capture('KLLNIK AM PORK');
    expect(second.provider_id).toBe(first.provider_id);
    expect(second.provider_name).toBe('Klinik am Park');
    expect((await list())[0]?.aliases).toEqual(['Kllnik am Pork']);
  });

  it('moves a spelling to the practice it was last used for', async () => {
    await capture('Praxis A', { provider_alias: 'Muster-Abrechnung' });
    const second = await capture('Praxis B', { provider_alias: 'Muster-Abrechnung' });
    expect((await capture('Muster-Abrechnung')).provider_id).toBe(second.provider_id);
  });

  it('never takes the name of another practice for a spelling', async () => {
    const first = await capture('Klinik am Park');
    await capture('Klinik am Ring', { provider_alias: 'Klinik am Park' });
    expect((await capture('Klinik am Park')).provider_id).toBe(first.provider_id);
  });

  it('takes the kind stated last as the preset, without touching earlier invoices', async () => {
    const first = await capture('Physio Weber', { provider_type: 'arzt' });
    await capture('Physio Weber', { provider_type: 'sonstiges' });
    await capture('Physio Weber');
    expect((await list())[0]?.provider_type).toBe('sonstiges');
    const stored = await send<InvoiceWithPositions>('GET', `/api/invoices/${first.id}`);
    expect(stored.provider_type).toBe('arzt');
  });
});

describe('correcting the name of an invoice', () => {
  it('renames a practice that has no other invoice and remembers the misread name', async () => {
    const invoice = await capture('Kllnik am Pork');
    const changed = await change(invoice.id, { provider_name: 'Klinik am Park' });
    expect(changed).toMatchObject({
      provider_id: invoice.provider_id,
      provider_name: 'Klinik am Park',
    });
    expect(await list()).toMatchObject([{ name: 'Klinik am Park', aliases: ['Kllnik am Pork'] }]);
  });

  it('forgets a wholly different name, which may be the letterhead of a billing service', async () => {
    const invoice = await capture('Muster-Abrechnung GmbH');
    await change(invoice.id, { provider_name: 'Dr. Lindner' });
    expect(await list()).toMatchObject([{ name: 'Dr. Lindner', aliases: [] }]);
  });

  it('gives the invoice a practice of its own while others keep theirs', async () => {
    const first = await capture('Muster-Abrechnung GmbH');
    const second = await capture('Muster-Abrechnung GmbH', { provider_type: 'zahnarzt' });
    const changed = await change(second.id, { provider_name: 'Dr. Lindner' });
    expect(changed.provider_id).not.toBe(first.provider_id);
    expect(await list()).toMatchObject([
      { name: 'Dr. Lindner', provider_type: 'zahnarzt', invoice_count: 1 },
      { name: 'Muster-Abrechnung GmbH', invoice_count: 1 },
    ]);
  });

  it('renames the practice on all its invoices when told so', async () => {
    const first = await capture('Kllnik am Pork');
    const second = await capture('Kllnik am Pork');
    await change(second.id, { provider_name: 'Klinik am Park', rename_provider: true });
    const stored = await send<InvoiceWithPositions>('GET', `/api/invoices/${first.id}`);
    expect(stored.provider_name).toBe('Klinik am Park');
    expect(await names()).toEqual(['Klinik am Park']);
  });

  it('moves the invoice to a known practice and leaves no misread one behind', async () => {
    const right = await capture('Klinik am Park');
    const wrong = await capture('Kllnik am Pork');
    const changed = await change(wrong.id, { provider_name: 'Klinik am Park' });
    expect(changed.provider_id).toBe(right.provider_id);
    expect(await list()).toMatchObject([
      { name: 'Klinik am Park', aliases: ['Kllnik am Pork'], invoice_count: 2 },
    ]);
  });

  it('only changes the typing if the name stays the same', async () => {
    const first = await capture('klinik am park');
    await capture('klinik am park');
    await change(first.id, { provider_name: 'Klinik am Park' });
    expect(await list()).toMatchObject([{ name: 'Klinik am Park', aliases: [], invoice_count: 2 }]);
  });

  it('works on a paid invoice, where nothing else can be changed', async () => {
    const invoice = await capture('Kllnik am Pork');
    await send('POST', `/api/invoices/${invoice.id}/review`, { status: 'geprüft' });
    await send('POST', `/api/invoices/${invoice.id}/payment`, { status: 'bezahlt' });
    const changed = await change(invoice.id, {
      provider_name: 'Klinik am Park',
      rename_provider: true,
      notes: 'Knie',
    });
    expect(changed).toMatchObject({ provider_name: 'Klinik am Park', notes: 'Knie' });
    await change(invoice.id, { provider_type: 'krankenhaus' }, 422);
  });

  it('leaves the practice alone when the name is not part of the change', async () => {
    const invoice = await capture('Klinik am Park');
    const changed = await change(invoice.id, { notes: 'Knie' });
    expect(changed.provider_id).toBe(invoice.provider_id);
  });

  it('links an invoice that has none yet', async () => {
    const { id } = ctx.db
      .insert(invoices)
      .values({
        insured_person_id: insuredPersonId,
        invoice_date: '2026-01-10',
        provider_name: 'Alte Praxis',
        total_amount: 10,
      })
      .returning()
      .get();
    expect((await change(id, { notes: 'x' })).provider_id).toBeNull();
    expect((await change(id, { provider_name: 'Alte Praxis' })).provider_id).toEqual(
      expect.any(String),
    );
  });
});

describe('deleting an invoice', () => {
  it('takes the practice along, unless someone entered how to reach it', async () => {
    const first = await capture('Kllnik am Pork');
    const second = await capture('Klinik am Park');
    await send('PUT', `/api/providers/${second.provider_id}`, { phone: '030 1' });
    await send('DELETE', `/api/invoices/${first.id}`, undefined, 204);
    await send('DELETE', `/api/invoices/${second.id}`, undefined, 204);
    expect(await list()).toMatchObject([{ name: 'Klinik am Park', invoice_count: 0 }]);
  });

  it('answers 404 for an invoice that does not exist', async () => {
    await send('DELETE', `/api/invoices/${crypto.randomUUID()}`, undefined, 404);
  });
});

describe('/api/providers', () => {
  it('creates, reads and lists by name', async () => {
    await send('POST', '/api/providers', { name: 'Zahnarztpraxis am Markt' }, 201);
    const created = await send<Provider>(
      'POST',
      '/api/providers',
      { name: 'Ärztehaus Nord', phone: '030 23125 410', email: 'info@nord.example' },
      201,
    );
    expect(await send('GET', `/api/providers/${created.id}`)).toEqual(created);
    expect(await names()).toEqual(['Ärztehaus Nord', 'Zahnarztpraxis am Markt']);
  });

  it('takes a new name over to the invoices', async () => {
    const invoice = await capture('Praxis Dr. Alt');
    const renamed = await send<Provider>('PUT', `/api/providers/${invoice.provider_id}`, {
      name: 'Praxis Dr. Neu',
    });
    expect(renamed.name).toBe('Praxis Dr. Neu');
    const stored = await send<InvoiceWithPositions>('GET', `/api/invoices/${invoice.id}`);
    expect(stored.provider_name).toBe('Praxis Dr. Neu');
  });

  it('replaces the spellings, so that a wrong one can be taken away', async () => {
    const invoice = await capture('Klinik am Park', { provider_alias: 'Kllnik am Pork' });
    const path = `/api/providers/${invoice.provider_id}`;
    await send('PUT', path, { aliases: ['Klinik a. Park', 'Klinik am Park'] });
    expect((await list())[0]?.aliases).toEqual(['Klinik a. Park']);
    await send('PUT', path, { aliases: [] });
    expect((await list())[0]?.aliases).toEqual([]);
  });

  it('refuses a name another practice has', async () => {
    const first = await capture('Klinik am Park');
    await capture('Klinik am Ring');
    await send('POST', '/api/providers', { name: 'KLINIK AM RING' }, 409);
    await send('PUT', `/api/providers/${first.provider_id}`, { name: 'Klinik am Ring' }, 409);
    await send('PUT', `/api/providers/${first.provider_id}`, { name: 'KLINIK am Park' });
  });

  it('refuses an e-mail address that is none', async () => {
    await send('POST', '/api/providers', { name: 'X', email: 'keine' }, 400);
  });

  it('deletes only a practice without invoices', async () => {
    const invoice = await capture('Klinik am Park');
    await send('DELETE', `/api/providers/${invoice.provider_id}`, undefined, 409);
    const unused = await send<Provider>('POST', '/api/providers', { name: 'Unbenutzt' }, 201);
    await send('DELETE', `/api/providers/${unused.id}`, undefined, 204);
    await send('GET', `/api/providers/${unused.id}`, undefined, 404);
    await send('PUT', `/api/providers/${unused.id}`, { phone: '1' }, 404);
  });
});

describe('two practices that are the same one', () => {
  const merge = (id: string, source_id: string, status = 200) =>
    send<Provider>('POST', `/api/providers/${id}/merge`, { source_id }, status);

  it('become one with all invoices, spellings and what was entered about them', async () => {
    const { provider_id: target } = await capture('Klinik am Park');
    const misread = await capture('Kllnik am Pork', { provider_type: 'krankenhaus' });
    const source = misread.provider_id!;
    await send('PUT', `/api/providers/${target}`, { phone: '030 1', notes: 'Vormittags.' });
    await send('PUT', `/api/providers/${source}`, {
      phone: '030 2',
      email: 'praxis@example.org',
      notes: 'Frau Muster fragen.',
      aliases: ['Klinik arn Park'],
    });

    expect(await merge(target!, source)).toMatchObject({
      name: 'Klinik am Park',
      provider_type: 'krankenhaus',
      phone: '030 1',
      email: 'praxis@example.org',
      notes: 'Vormittags.\nFrau Muster fragen.',
      aliases: ['Klinik arn Park', 'Kllnik am Pork'],
      invoice_count: 2,
    });
    expect(await names()).toEqual(['Klinik am Park']);
    expect(await send('GET', `/api/invoices/${misread.id}`)).toMatchObject({
      provider_id: target,
      provider_name: 'Klinik am Park',
    });
  });

  it('must both exist and be two', async () => {
    const { provider_id: id } = await capture('Klinik am Park');
    await merge(id!, id!, 400);
    await merge(id!, '00000000-0000-4000-8000-000000000000', 404);
    expect(await names()).toEqual(['Klinik am Park']);
  });
});

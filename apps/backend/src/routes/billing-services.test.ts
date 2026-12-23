// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Billing services: they come into being with an invoice that is to be paid to them and
// follow its corrections.

import type { BillingService, InvoiceWithPositions } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let insuredPersonId: string;

beforeEach(() => {
  ({ insuredPersonId } = seedInsured(ctx.db));
});

const IBAN = 'DE89370400440532013000';
const OTHER_IBAN = 'DE02120300000000202051';
const NAME = 'Muster-Abrechnung GmbH';

async function send<T>(method: string, path: string, body?: unknown, status = 200): Promise<T> {
  const res = await ctx.json(method, path, body);
  expect(res.status, await res.clone().text()).toBe(status);
  return (status === 204 ? undefined : await res.json()) as T;
}

const capture = (payee_name: string | null, extra: Record<string, unknown> = {}) =>
  send<InvoiceWithPositions>(
    'POST',
    '/api/invoices',
    {
      insured_person_id: insuredPersonId,
      invoice_date: '2026-03-15',
      provider_name: 'Klinik am Park',
      total_amount: 100,
      iban: IBAN,
      payee_name,
      ...extra,
    },
    201,
  );
const change = (id: string, body: Record<string, unknown>) =>
  send<InvoiceWithPositions>('PUT', `/api/invoices/${id}`, body);
const stored = (id: string) => send<InvoiceWithPositions>('GET', `/api/invoices/${id}`);
const list = () => send<BillingService[]>('GET', '/api/billing-services');
const update = (id: string | null, body: Record<string, unknown>, status = 200) =>
  send<BillingService>('PUT', `/api/billing-services/${id}`, body, status);

describe('an invoice and its billing service', () => {
  it('creates the billing service of a new account holder', async () => {
    const invoice = await capture(NAME);
    expect(await list()).toEqual([
      {
        id: invoice.billing_service_id,
        name: NAME,
        phone: null,
        portal_url: null,
        notes: null,
        invoice_count: 1,
        created_at: expect.any(String),
      },
    ]);
  });

  it('finds a known one however its name is typed, for another practice as well', async () => {
    const first = await capture(NAME);
    const second = await capture('MUSTER ABRECHNUNG GMBH', {
      provider_name: 'Dr. Lindner',
      iban: OTHER_IBAN,
    });
    expect(second).toMatchObject({
      billing_service_id: first.billing_service_id,
      payee_name: NAME,
    });
    expect(await list()).toMatchObject([{ invoice_count: 2 }]);
  });

  it.each([
    ['nobody else is named', null],
    ['the name is the practice in another form', 'Klinik am Park gGmbH'],
    ['the doctor holds the account', 'Dr. med. Anna Lindner'],
  ])('creates none when %s', async (_case, payee) => {
    const invoice = await capture(payee);
    expect(invoice).toMatchObject({ billing_service_id: null, payee_name: payee });
    expect(await list()).toEqual([]);
  });

  it('takes another name for the same account as the correction of the old one', async () => {
    const first = await capture('Muster-Abrechnnug GmbH');
    const second = await capture(NAME);
    expect(second.billing_service_id).toBe(first.billing_service_id);
    expect((await stored(first.id)).payee_name).toBe(NAME);
    expect(await list()).toMatchObject([{ name: NAME, invoice_count: 2 }]);
  });
});

describe('changing an invoice', () => {
  it('corrects the name and keeps what was entered about it', async () => {
    const invoice = await capture('Muster-Abrechnnug GmbH');
    await update(invoice.billing_service_id, { phone: '030 23125 700' });
    const changed = await change(invoice.id, { payee_name: NAME });
    expect(changed.billing_service_id).toBe(invoice.billing_service_id);
    expect(await list()).toMatchObject([{ name: NAME, phone: '030 23125 700' }]);
  });

  it('only changes the typing if the name stays the same', async () => {
    const invoice = await capture('Muster-Abrechnung Gmbh');
    await change(invoice.id, { payee_name: NAME });
    expect(await list()).toMatchObject([{ name: NAME, invoice_count: 1 }]);
  });

  it('moves it to another one and leaves no empty one behind', async () => {
    const invoice = await capture('Verrechnungsstelle Nord');
    const changed = await change(invoice.id, { payee_name: NAME, iban: OTHER_IBAN });
    expect(await list()).toMatchObject([{ id: changed.billing_service_id, name: NAME }]);
  });

  it('keeps one without invoices if something was entered about it', async () => {
    const invoice = await capture(NAME);
    await update(invoice.billing_service_id, { portal_url: 'https://portal.example.org' });
    const changed = await change(invoice.id, { payee_name: null });
    expect(changed).toMatchObject({ billing_service_id: null, payee_name: null });
    expect(await list()).toMatchObject([{ name: NAME, invoice_count: 0 }]);
  });

  it('leaves it alone when the change is about something else', async () => {
    const invoice = await capture(NAME);
    const changed = await change(invoice.id, { notes: 'Knie' });
    expect(changed).toMatchObject({
      billing_service_id: invoice.billing_service_id,
      payee_name: NAME,
    });
  });

  it('works on a paid invoice', async () => {
    const invoice = await capture(null);
    await send('POST', `/api/invoices/${invoice.id}/review`, { status: 'geprüft' });
    await send('POST', `/api/invoices/${invoice.id}/payment`, { status: 'bezahlt' });
    const changed = await change(invoice.id, { payee_name: NAME });
    expect(changed.billing_service_id).not.toBeNull();
  });

  it('removes it together with its last invoice', async () => {
    const invoice = await capture(NAME);
    await send('DELETE', `/api/invoices/${invoice.id}`, undefined, 204);
    expect(await list()).toEqual([]);
  });
});

describe('/api/billing-services', () => {
  it('renames it on all its invoices', async () => {
    const invoice = await capture('Muster-Abrechnnug GmbH');
    await update(invoice.billing_service_id, { name: NAME });
    expect((await stored(invoice.id)).payee_name).toBe(NAME);
  });

  it('refuses the name of another one', async () => {
    await capture(NAME);
    const other = await capture('Verrechnungsstelle Nord', { iban: OTHER_IBAN });
    await update(other.billing_service_id, { name: 'muster abrechnung gmbh' }, 409);
  });

  it('merges two: invoices move, contact details fill the gaps', async () => {
    const target = await capture(NAME);
    const source = await capture('M. Abrechnung GmbH', { iban: OTHER_IBAN });
    await update(target.billing_service_id, { phone: '030 23125 700', notes: 'Werktags' });
    await update(source.billing_service_id, {
      phone: '030 1',
      portal_url: 'https://portal.example.org',
      notes: 'Kundennummer 7104',
    });
    const merged = await send<BillingService>(
      'POST',
      `/api/billing-services/${target.billing_service_id}/merge`,
      { source_id: source.billing_service_id },
    );
    expect(merged).toMatchObject({
      name: NAME,
      phone: '030 23125 700',
      portal_url: 'https://portal.example.org',
      notes: 'Werktags\nKundennummer 7104',
      invoice_count: 2,
    });
    expect((await stored(source.id)).payee_name).toBe(NAME);
    expect(await list()).toHaveLength(1);
  });

  it('does not merge one with itself', async () => {
    const { billing_service_id: id } = await capture(NAME);
    await send('POST', `/api/billing-services/${id}/merge`, { source_id: id }, 400);
  });

  it('deletes only what no invoice needs', async () => {
    const invoice = await capture(NAME);
    const id = invoice.billing_service_id;
    await send('DELETE', `/api/billing-services/${id}`, undefined, 409);
    await update(id, { phone: '030 23125 700' });
    await send('DELETE', `/api/invoices/${invoice.id}`, undefined, 204);
    await send('DELETE', `/api/billing-services/${id}`, undefined, 204);
    await send('GET', `/api/billing-services/${id}`, undefined, 404);
  });
});

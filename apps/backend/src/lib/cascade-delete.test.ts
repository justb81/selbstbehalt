// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0

import type { BillingService, InvoiceWithPositions, Provider } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let first: ReturnType<typeof seedInsured>;
let second: ReturnType<typeof seedInsured>;

beforeEach(() => {
  first = seedInsured(ctx.db);
  second = seedInsured(ctx.db, { person: { name: 'Max Mustermann' } });
});

async function capture(insured_person_id: string, provider_name: string, payee_name: string) {
  const res = await ctx.json('POST', '/api/invoices', {
    insured_person_id,
    invoice_date: '2026-03-15',
    provider_name,
    payee_name,
    total_amount: 100,
  });
  expect(res.status).toBe(201);
  return (await res.json()) as InvoiceWithPositions;
}

const namesAt = async (path: string) => {
  const rows = (await (await ctx.app.request(path)).json()) as (Provider | BillingService)[];
  return rows.map((row) => row.name).sort();
};

describe('deleteWithInvoices', () => {
  it.each([
    ['person', () => `/api/persons/${first.personId}`],
    ['contract', () => `/api/contracts/${first.contractId}`],
    ['insured person', () => `/api/insured/${first.insuredPersonId}`],
  ])('takes what only the invoices of the %s named', async (_, path) => {
    await capture(first.insuredPersonId, 'Klinik am Park', 'Verrechnungsstelle Nord');
    await capture(first.insuredPersonId, 'Dr. Lindner', 'Muster-Abrechnung GmbH');
    await capture(second.insuredPersonId, 'Dr. Lindner', 'Muster-Abrechnung GmbH');

    expect((await ctx.json('DELETE', path())).status).toBe(204);
    expect(await namesAt('/api/providers')).toEqual(['Dr. Lindner']);
    expect(await namesAt('/api/billing-services')).toEqual(['Muster-Abrechnung GmbH']);
  });

  it('keeps a practice that never had an invoice', async () => {
    await ctx.json('POST', '/api/providers', { name: 'Augenzentrum am Ring' });
    await capture(first.insuredPersonId, 'Klinik am Park', 'Nord GmbH');

    expect((await ctx.json('DELETE', `/api/persons/${first.personId}`)).status).toBe(204);
    expect(await namesAt('/api/providers')).toEqual(['Augenzentrum am Ring']);
  });

  it('keeps those someone entered something about', async () => {
    const invoice = await capture(first.insuredPersonId, 'Klinik am Park', 'Nord GmbH');
    await ctx.json('PUT', `/api/providers/${invoice.provider_id}`, { phone: '030 1' });
    await ctx.json('PUT', `/api/billing-services/${invoice.billing_service_id}`, {
      phone: '030 2',
    });

    expect((await ctx.json('DELETE', `/api/persons/${first.personId}`)).status).toBe(204);
    expect(await namesAt('/api/providers')).toEqual(['Klinik am Park']);
    expect(await namesAt('/api/billing-services')).toEqual(['Nord GmbH']);
  });
});

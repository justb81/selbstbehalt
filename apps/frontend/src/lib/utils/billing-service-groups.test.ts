// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { billingService, invoice } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import { billingServicesOf, groupByBillingService, paidAccounts } from './billing-service-groups';

const MUSTER = billingService({ id: 'muster', name: 'Muster-Abrechnung GmbH', invoice_count: 3 });
const NORD = billingService({ id: 'nord', name: 'Verrechnungsstelle Nord', invoice_count: 1 });
const UNUSED = billingService({ id: 'unused', name: 'Zahnabrechnung', invoice_count: 0 });
const NAMES: Record<string, string> = { muster: MUSTER.name, nord: NORD.name };

const billed = (
  billing_service_id: string | null,
  provider_id: string,
  invoice_date: string,
  extra: Parameters<typeof invoice>[0] = {},
) =>
  invoice({
    billing_service_id,
    payee_name: billing_service_id && NAMES[billing_service_id],
    provider_id,
    invoice_date,
    ...extra,
  });

const INVOICES = [
  billed('muster', 'park', '2026-01-10'),
  billed('muster', 'park', '2026-02-10'),
  billed('muster', 'ring', '2025-03-10'),
  billed('nord', 'park', '2026-04-10'),
  billed(null, 'seidel', '2026-05-10'),
];

describe('groupByBillingService', () => {
  it('counts the practices of each and lists unused ones as well', () => {
    expect(
      groupByBillingService([MUSTER, NORD, UNUSED], INVOICES, {
        matches: () => true,
        includeUnused: true,
      }),
    ).toEqual([
      { service: { id: 'muster', name: MUSTER.name }, practices: 2 },
      { service: { id: 'nord', name: NORD.name }, practices: 1 },
      { service: { id: 'unused', name: UNUSED.name }, practices: 0 },
    ]);
  });

  it('leaves out those the filter has no invoice for', () => {
    const groups = groupByBillingService([MUSTER, NORD, UNUSED], INVOICES, {
      matches: ({ invoice_date }) => invoice_date.startsWith('2025'),
      includeUnused: false,
    });
    expect(groups).toEqual([{ service: { id: 'muster', name: MUSTER.name }, practices: 1 }]);
  });
});

describe('billingServicesOf', () => {
  it('names each once, the one of the latest invoice first', () => {
    expect(billingServicesOf('park', INVOICES)).toEqual([
      { id: 'nord', name: NORD.name },
      { id: 'muster', name: MUSTER.name },
    ]);
  });

  it('names none for a practice that collects its money itself', () => {
    expect(billingServicesOf('seidel', INVOICES)).toEqual([]);
  });
});

describe('paidAccounts', () => {
  const OLD = 'DE89370400440532013000';
  const NEW = 'DE02120300000000202051';
  const paid = (iban: string, paid_on: string | null) =>
    billed('muster', 'park', '2026-01-10', { iban, status: { payment: 'bezahlt', paid_on } });

  it('lists each account with its latest payment, the one paid last first', () => {
    expect(
      paidAccounts('muster', [
        paid(OLD, '2025-02-01'),
        paid(NEW, '2026-03-01'),
        paid(OLD, '2025-08-01'),
        paid(OLD, null),
      ]),
    ).toEqual([
      { iban: NEW, paidOn: '2026-03-01' },
      { iban: OLD, paidOn: '2025-08-01' },
    ]);
  });

  it('knows an account that was paid on an unknown day', () => {
    expect(paidAccounts('muster', [paid(OLD, null)])).toEqual([{ iban: OLD, paidOn: null }]);
  });

  it('does not trust an account nobody has paid to yet', () => {
    expect(
      paidAccounts('muster', [
        billed('muster', 'park', '2026-01-10', { iban: OLD }),
        billed('nord', 'park', '2026-01-10', { iban: NEW, status: { payment: 'bezahlt' } }),
      ]),
    ).toEqual([]);
  });
});

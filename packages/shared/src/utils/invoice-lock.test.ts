// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { invoiceStatus } from '../testing/fixtures.js';
import { isAllowedOnLockedInvoice, isInvoiceLocked } from './invoice-lock.js';

describe('isInvoiceLocked', () => {
  it('stays open until money has moved', () => {
    expect(isInvoiceLocked(invoiceStatus({ review: 'geprüft' }))).toBe(false);
  });

  it.each([
    { payment: 'bezahlt' },
    { submission: 'eingereicht' },
    { submission: 'erstattet' },
  ] as const)('locks with %o', (over) => {
    expect(isInvoiceLocked(invoiceStatus({ review: 'geprüft', ...over }))).toBe(true);
  });
});

describe('isAllowedOnLockedInvoice', () => {
  it('lets the practice and the notes through', () => {
    expect(
      isAllowedOnLockedInvoice({
        provider_name: 'Klinik am Park',
        rename_provider: true,
        notes: null,
      }),
    ).toBe(true);
  });

  it('lets the transfer data through, because a submitted invoice still has to be paid', () => {
    expect(
      isAllowedOnLockedInvoice({
        iban: 'DE89370400440532013000',
        payee_name: 'Muster-Abrechnung GmbH',
        payment_reference: null,
      }),
    ).toBe(true);
  });

  it('stops everything a calculation reads, also next to an allowed field', () => {
    expect(isAllowedOnLockedInvoice({ total_amount: 12 })).toBe(false);
    expect(isAllowedOnLockedInvoice({ notes: 'ok', positions: [] })).toBe(false);
  });
});

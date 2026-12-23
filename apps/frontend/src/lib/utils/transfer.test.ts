// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { invoice } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import { checkAccount, compactTransfer, knownAccounts, transferOf } from './transfer.js';

const IBAN_A = 'DE89370400440532013000';
const IBAN_B = 'DE02120300000000202051';
const paid = { payment: 'bezahlt' } as const;

describe('transferOf', () => {
  it('pays the practice with the invoice number unless the invoice says otherwise', () => {
    expect(
      transferOf(
        invoice({ iban: IBAN_A, invoice_number: 'KP-7104', provider_name: 'Klinik am Park' }),
      ),
    ).toEqual({ payee: 'Klinik am Park', iban: IBAN_A, amount: 100, reference: 'KP-7104' });
    expect(
      transferOf(
        invoice({
          iban: IBAN_A,
          invoice_number: 'KP-7104',
          payee_name: 'Muster-Abrechnung GmbH',
          payment_reference: '99 1234',
        }),
      ),
    ).toMatchObject({ payee: 'Muster-Abrechnung GmbH', reference: '99 1234' });
  });

  it('names the date when there is no number', () => {
    const { reference } = transferOf(
      invoice({ iban: IBAN_A, invoice_number: ' ', invoice_date: '2026-12-18' }),
    )!;
    expect(reference).toBe('Rechnung vom 18.12.2026');
  });

  it('is unknown without an IBAN', () => {
    expect(transferOf(invoice())).toBeNull();
  });
});

describe('compactTransfer', () => {
  const invoiceData = { providerName: 'Klinik am Park', invoiceNumber: 'KP-7104' };

  it('drops what the invoice says already', () => {
    expect(
      compactTransfer(
        {
          iban: 'DE89 3704 0044 0532 0130 00',
          payee_name: ' KLINIK am Park ',
          payment_reference: 'KP-7104 ',
        },
        invoiceData,
      ),
    ).toEqual({ iban: IBAN_A, payee_name: null, payment_reference: null });
  });

  it('keeps what differs and turns empty fields into unknown', () => {
    expect(
      compactTransfer(
        { iban: ' ', payee_name: 'Muster-Abrechnung GmbH', payment_reference: '99 1234' },
        invoiceData,
      ),
    ).toEqual({
      iban: null,
      payee_name: 'Muster-Abrechnung GmbH',
      payment_reference: '99 1234',
    });
  });
});

it('knownAccounts names each account once, with its latest holder', () => {
  expect(
    knownAccounts([
      invoice({ iban: IBAN_A, invoice_date: '2026-01-01', payee_name: 'Muster-Abrechnnng GmbH' }),
      invoice({ iban: IBAN_A, invoice_date: '2026-05-01', payee_name: 'Muster-Abrechnung GmbH' }),
      invoice({ iban: IBAN_B, provider_name: 'Klinik am Park' }),
      invoice(),
    ]),
  ).toEqual([
    { iban: IBAN_A, payee: 'Muster-Abrechnung GmbH' },
    { iban: IBAN_B, payee: 'Klinik am Park' },
  ]);
});

describe('checkAccount', () => {
  const current = invoice({ id: 'new', iban: IBAN_B });

  it('recognises an account that was paid before, whoever sent the invoice', () => {
    expect(
      checkAccount(current, [
        current,
        invoice({ id: 'a', iban: IBAN_B, provider_id: 'other', status: paid }),
        invoice({ id: 'b', iban: IBAN_A, status: paid }),
      ]),
    ).toEqual({ kind: 'used' });
  });

  it('points out another account of the same practice, naming the latest one', () => {
    expect(
      checkAccount(current, [
        invoice({ id: 'a', iban: IBAN_A, invoice_date: '2026-02-01', status: paid }),
        invoice({
          id: 'b',
          iban: 'AT611904300234573201',
          invoice_date: '2025-02-01',
          status: paid,
        }),
      ]),
    ).toEqual({ kind: 'changed', previous: IBAN_A });
  });

  it('points out another account of the same payee behind another practice', () => {
    const payee_name = 'Muster-Abrechnung GmbH';
    expect(
      checkAccount(invoice({ id: 'new', iban: IBAN_B, payee_name, provider_id: 'prov-2' }), [
        invoice({ id: 'a', iban: IBAN_A, payee_name, status: paid }),
      ]),
    ).toEqual({ kind: 'changed', previous: IBAN_A });
  });

  it.each([
    ['nothing else is known', []],
    ['the same account stands only on an unpaid invoice', [invoice({ id: 'a', iban: IBAN_B })]],
    ['the practice was paid without a known account', [invoice({ id: 'a', status: paid })]],
    [
      'someone else was paid',
      [
        invoice({
          id: 'a',
          iban: IBAN_A,
          provider_id: 'prov-2',
          provider_name: 'Labor Nord',
          status: paid,
        }),
      ],
    ],
    [
      'practices were never linked',
      [
        invoice({
          id: 'a',
          iban: IBAN_A,
          provider_id: null,
          provider_name: 'Labor Nord',
          status: paid,
        }),
      ],
    ],
  ])('is the first transfer when %s', (_case, others) => {
    const provider_id = _case === 'practices were never linked' ? null : 'prov-1';
    expect(checkAccount({ ...current, provider_id }, others)).toEqual({ kind: 'first' });
  });
});

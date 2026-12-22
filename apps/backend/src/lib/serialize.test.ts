// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { serializeInsuredPerson, serializeInvoice, toPositionInsert } from './serialize.js';

const ID = '3f9a8c2e-1d4b-4c6a-9e2f-7b1c0d5e6a7f';
const position = {
  goae_number: '0001',
  treatment_date: '2026-06-01',
  multiplier: 2.3,
  base_amount: 4.66,
  charged_amount: 10.72,
};

describe('toPositionInsert', () => {
  it('adds the parent id and defaults quantity to 1', () => {
    expect(toPositionInsert(ID, position)).toEqual({ ...position, invoice_id: ID, quantity: 1 });
  });

  it('keeps a supplied quantity', () => {
    expect(toPositionInsert(ID, { ...position, quantity: 3 }).quantity).toBe(3);
  });
});

describe('serializers', () => {
  it('add the joined person_name to the insured-person row', () => {
    const row = { id: ID } as Parameters<typeof serializeInsuredPerson>[0];
    expect(serializeInsuredPerson(row, 'Anna Muster')).toEqual({
      id: ID,
      person_name: 'Anna Muster',
    });
  });

  it('add the derived status and self-borne amount to the invoice row', () => {
    const invoice = { id: ID } as Parameters<typeof serializeInvoice>[0]['invoice'];
    const status = {
      review: 'geprüft' as const,
      clarification: 'keine_rückfrage' as const,
      payment: 'bezahlt' as const,
      submission: 'nicht_eingereicht' as const,
      asked_on: null,
      paid_on: '2026-07-01',
    };
    expect(serializeInvoice({ invoice, status }, 22.5)).toEqual({
      id: ID,
      self_paid_amount: 22.5,
      status,
    });
  });
});

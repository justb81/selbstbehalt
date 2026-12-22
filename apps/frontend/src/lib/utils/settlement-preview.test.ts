// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { invoice, position } from '@selbstbehalt/shared/testing';
import type { InvoicePosition, InvoiceWithPositions } from '@selbstbehalt/shared';

import { previewSettlement } from './settlement-preview';

const submitted = (...positions: InvoicePosition[]): InvoiceWithPositions => ({
  ...invoice({ status: { review: 'geprüft', submission: 'eingereicht' } }),
  positions,
});

/** An earlier invoice of 2026 for which the insurer recognised `amount`. */
const settledBefore = (amount: number): InvoiceWithPositions => ({
  ...invoice({ id: 'before', status: { review: 'geprüft', submission: 'erstattet' } }),
  positions: [position({ id: 'b', charged_amount: amount, refund_amount: amount })],
});

const recognised = (...entries: [id: string, amount: number | null][]) =>
  entries.map(([id, refund_amount]) => ({ id, refund_amount }));

describe('previewSettlement', () => {
  it('credits everything while the Selbstbehalt is not used up', () => {
    expect(
      previewSettlement({
        invoice: submitted(position({ charged_amount: 21.44 })),
        refunds: recognised(['pos-1', 21.44]),
        history: [],
        selfRetention: 300,
      }),
    ).toEqual({ credited: 21.44, paidOut: 0, year: 2026, deductibleUsed: 21.44 });
  });

  it('pays out what goes beyond the rest of the Selbstbehalt', () => {
    expect(
      previewSettlement({
        invoice: submitted(position({ charged_amount: 2140 })),
        refunds: recognised(['pos-1', 2080]),
        history: [settledBefore(200)],
        selfRetention: 600,
      }),
    ).toEqual({ credited: 400, paidOut: 1680, year: 2026, deductibleUsed: 600 });
  });

  it('pays out everything once the Selbstbehalt is used up', () => {
    expect(
      previewSettlement({
        invoice: submitted(position({ charged_amount: 50 })),
        refunds: recognised(['pos-1', 50]),
        history: [settledBefore(700)],
        selfRetention: 600,
      }),
    ).toMatchObject({ credited: 0, paidOut: 50 });
  });

  it('counts neither the invoice itself nor one that is not settled yet', () => {
    const current = submitted(position({ charged_amount: 50, eligible_amount: 50 }));
    expect(
      previewSettlement({
        invoice: current,
        refunds: recognised(['pos-1', 50]),
        history: [current, { ...settledBefore(600), id: 'open', status: current.status }],
        selfRetention: 600,
      }),
    ).toMatchObject({ credited: 50, paidOut: 0, deductibleUsed: 50 });
  });

  it('fills the Selbstbehalt of each Leistungsjahr on its own', () => {
    const preview = previewSettlement({
      invoice: submitted(
        position({ id: 'old', treatment_date: '2025-12-30', charged_amount: 400 }),
        position({ id: 'new', treatment_date: '2026-01-02', charged_amount: 500 }),
      ),
      refunds: recognised(['old', 400], ['new', 500]),
      history: [],
      selfRetention: 300,
    });
    expect(preview).toEqual({ credited: 600, paidOut: 300, year: 2026, deductibleUsed: 300 });
  });

  it('takes a missing amount as nothing recognised', () => {
    expect(
      previewSettlement({
        invoice: submitted(position(), position({ id: 'pos-2' })),
        refunds: recognised(['pos-1', null]),
        history: [],
        selfRetention: 300,
      }),
    ).toMatchObject({ credited: 0, paidOut: 0, deductibleUsed: 0 });
  });
});

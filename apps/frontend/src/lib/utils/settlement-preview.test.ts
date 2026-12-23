// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { component, fullCover, invoice, position } from '@selbstbehalt/shared/testing';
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

/** One Tarifbaustein with this Selbstbehalt. */
const cover = (self_retention: number) => [component({ self_retention })];

const recognised = (...entries: [id: string, amount: number | null][]) =>
  entries.map(([id, refund_amount]) => ({ id, refund_amount }));

describe('previewSettlement', () => {
  it('credits everything while the Selbstbehalt is not used up', () => {
    expect(
      previewSettlement({
        invoice: submitted(position({ charged_amount: 21.44 })),
        refunds: recognised(['pos-1', 21.44]),
        history: [],
        components: cover(300),
      }),
    ).toEqual({
      credited: 21.44,
      paidOut: 0,
      year: 2026,
      deductible: 300,
      deductibleUsed: 21.44,
      streakHolds: true,
    });
  });

  it('pays out what goes beyond the rest of the Selbstbehalt', () => {
    expect(
      previewSettlement({
        invoice: submitted(position({ charged_amount: 2140 })),
        refunds: recognised(['pos-1', 2080]),
        history: [settledBefore(200)],
        components: cover(600),
      }),
    ).toEqual({
      credited: 400,
      paidOut: 1680,
      year: 2026,
      deductible: 600,
      deductibleUsed: 600,
      streakHolds: false,
    });
  });

  it('pays out everything once the Selbstbehalt is used up', () => {
    expect(
      previewSettlement({
        invoice: submitted(position({ charged_amount: 50 })),
        refunds: recognised(['pos-1', 50]),
        history: [settledBefore(700)],
        components: cover(600),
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
        components: cover(600),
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
      components: cover(300),
    });
    expect(preview).toMatchObject({
      credited: 600,
      paidOut: 300,
      year: 2026,
      deductibleUsed: 300,
    });
  });

  it('takes a missing amount as nothing recognised', () => {
    expect(
      previewSettlement({
        invoice: submitted(position(), position({ id: 'pos-2' })),
        refunds: recognised(['pos-1', null]),
        history: [],
        components: cover(300),
      }),
    ).toMatchObject({ credited: 0, paidOut: 0, deductibleUsed: 0 });
  });

  it('shows the Selbstbehalt of the component that covers most of the invoice', () => {
    const components = [
      component({ self_retention: 600 }),
      component({
        id: 'comp-2',
        kind: 'zahn',
        self_retention: 50,
        bre_relevant: false,
        included_benefits: fullCover('zahnbehandlung'),
      }),
    ];
    const preview = previewSettlement({
      invoice: submitted(
        position({ id: 'z', benefit_category: 'zahnbehandlung', charged_amount: 200 }),
        position({ id: 'a', benefit_category: 'ambulant', charged_amount: 30 }),
      ),
      refunds: recognised(['z', 180], ['a', 30]),
      history: [settledBefore(200)],
      components,
    });
    expect(preview).toEqual({
      credited: 80, // 50 € of the dental component, 30 € of the main one
      paidOut: 130,
      year: 2026,
      deductible: 50,
      deductibleUsed: 50,
      // The dental component does not count for the refund.
      streakHolds: true,
    });
  });
});

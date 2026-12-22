// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { invoice, position } from '@selbstbehalt/shared/testing';
import type { InvoicePosition, InvoiceWithPositions } from '@selbstbehalt/shared';
import { buildRefundRows, defaultPositionRefund, refundTotal, spreadRefund } from './refund-rows';

const pos = (over: Partial<InvoicePosition> = {}): InvoicePosition =>
  position({ eligible_amount: 8.5, refund_amount: null, ...over });

const invoiceWith = (positions: InvoicePosition[]): InvoiceWithPositions => ({
  ...invoice({ status: { review: 'geprüft', submission: 'eingereicht' } }),
  positions,
});

/** Rows of a new statement, one per `[charged, eligible]`. */
const rowsOf = (...lines: [charged: number, eligible: number | null][]) =>
  buildRefundRows(
    invoiceWith(
      lines.map(([charged_amount, eligible_amount], i) =>
        pos({ id: `pos-${i + 1}`, charged_amount, eligible_amount }),
      ),
    ),
    'create',
  );

const amounts = (rows: ReturnType<typeof rowsOf>) => rows.map((row) => row.refund_amount);

describe('defaultPositionRefund', () => {
  it('pre-fills a first statement with the tariff estimate', () => {
    expect(defaultPositionRefund(pos(), 'create')).toBe(8.5);
  });

  it('falls back to the charged amount when no estimate exists', () => {
    expect(defaultPositionRefund(pos({ eligible_amount: null }), 'create')).toBe(10.72);
  });

  it('keeps a zero estimate — "nichts erstattungsfähig" is not "unbekannt"', () => {
    expect(defaultPositionRefund(pos({ eligible_amount: 0 }), 'create')).toBe(0);
  });

  it('pre-fills a correction with the stored refund', () => {
    expect(defaultPositionRefund(pos({ refund_amount: 7.25 }), 'edit')).toBe(7.25);
  });

  it('falls back to the estimate when correcting a position without a stored refund', () => {
    expect(defaultPositionRefund(pos(), 'edit')).toBe(8.5);
  });
});

describe('buildRefundRows', () => {
  it('maps every position to an editable row', () => {
    const rows = buildRefundRows(
      invoiceWith([pos(), pos({ id: 'pos-2', goae_number: '5' })]),
      'create',
    );
    expect(rows).toEqual([
      expect.objectContaining({ id: 'pos-1', goae_number: '0001', refund_amount: 8.5 }),
      expect.objectContaining({ id: 'pos-2', goae_number: '5', refund_amount: 8.5 }),
    ]);
    expect(rows[0]!.description).toBeNull();
    expect(refundTotal(rows)).toBe(17);
  });
});

describe('spreadRefund', () => {
  it('spreads the amount in proportion to the tariff estimate', () => {
    expect(amounts(spreadRefund(rowsOf([40, 30], [20, 10]), 20))).toEqual([15, 5]);
  });

  it('gives a position the tariff does not cover nothing', () => {
    expect(amounts(spreadRefund(rowsOf([40, 30], [20, 0]), 20))).toEqual([20, 0]);
  });

  it('goes by the charged amounts where the tariff yields nothing', () => {
    expect(amounts(spreadRefund(rowsOf([40, 0], [20, 0]), 30))).toEqual([20, 10]);
    expect(amounts(spreadRefund(rowsOf([40, null], [20, null]), 30))).toEqual([20, 10]);
  });

  it('loses no cent', () => {
    const rows = spreadRefund(rowsOf([50, 33], [50, 33], [50, 33]), 100);
    expect(refundTotal(rows)).toBe(100);
  });

  it('writes 0 to every position for a rejected invoice', () => {
    expect(amounts(spreadRefund(rowsOf([40, 30], [20, 10]), 0))).toEqual([0, 0]);
  });

  it('keeps amounts entered line by line while the total is unchanged', () => {
    const rows = rowsOf([40, 30], [20, 10]);
    rows[0]!.refund_amount = 12.34;
    rows[1]!.refund_amount = 0;
    expect(amounts(spreadRefund(rows, 12.34))).toEqual([12.34, 0]);
  });
});

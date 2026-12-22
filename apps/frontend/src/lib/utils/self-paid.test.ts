// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { invoiceStatus, position } from '@selbstbehalt/shared/testing';
import type { InvoiceStatus } from '@selbstbehalt/shared';

import { settlementAmounts } from './self-paid';

const settled = (
  selfPaid: number,
  lines: [charged: number, refund: number | null][],
  submission: InvoiceStatus['submission'] = 'erstattet',
) =>
  settlementAmounts({
    self_paid_amount: selfPaid,
    status: invoiceStatus({ submission }),
    positions: lines.map(([charged_amount, refund_amount]) =>
      position({ charged_amount, refund_amount }),
    ),
  });

describe('settlementAmounts', () => {
  it('credits everything recognised while nothing is paid out', () => {
    expect(settled(60, [[60, 50]])).toEqual({
      recognised: 50,
      paidOut: 0,
      creditedToDeductible: 50,
      notRecognised: 10,
      selfPaid: 60,
    });
  });

  it('splits an invoice that crosses the Selbstbehalt', () => {
    expect(
      settled(660, [
        [2000, 2000],
        [140, 80],
      ]),
    ).toEqual({
      recognised: 2080,
      paidOut: 1480,
      creditedToDeductible: 600,
      notRecognised: 60,
      selfPaid: 660,
    });
  });

  it('credits nothing when everything recognised was paid out', () => {
    expect(settled(10, [[60, 50]])).toMatchObject({ paidOut: 50, creditedToDeductible: 0 });
  });

  it('credits nothing for a rejected invoice', () => {
    expect(settled(60, [[60, 0]])).toMatchObject({
      recognised: 0,
      paidOut: 0,
      creditedToDeductible: 0,
      notRecognised: 60,
    });
  });

  it('knows nothing before the insurer has settled the invoice', () => {
    expect(settled(60, [[60, null]], 'eingereicht')).toBeNull();
  });
});

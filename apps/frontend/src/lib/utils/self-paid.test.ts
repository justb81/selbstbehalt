// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import type { InvoiceWithPositions } from '@selbstbehalt/shared';

import { creditedToDeductible } from './self-paid';

function invoice(
  submission: InvoiceWithPositions['status']['submission'],
  selfPaid: number,
  positions: { charged_amount: number; refund_amount: number | null }[],
) {
  return {
    self_paid_amount: selfPaid,
    status: { review: 'geprüft', payment: 'bezahlt', submission, paid_on: null },
    positions,
  } as InvoiceWithPositions;
}

describe('creditedToDeductible', () => {
  it('is the whole anerkannte amount while nothing is paid out', () => {
    const inv = invoice('erstattet', 60, [{ charged_amount: 60, refund_amount: 50 }]);
    expect(creditedToDeductible(inv)).toBe(50);
  });

  it('is only the credited part when the invoice crosses the Selbstbehalt', () => {
    const inv = invoice('erstattet', 660, [
      { charged_amount: 2000, refund_amount: 2000 },
      { charged_amount: 140, refund_amount: 80 },
    ]);
    expect(creditedToDeductible(inv)).toBe(600);
  });

  it('is 0 when everything anerkannte was paid out', () => {
    const inv = invoice('erstattet', 10, [{ charged_amount: 60, refund_amount: 50 }]);
    expect(creditedToDeductible(inv)).toBe(0);
  });

  it('is 0 for a rejected invoice — nothing was anerkannt', () => {
    const inv = invoice('erstattet', 60, [{ charged_amount: 60, refund_amount: 0 }]);
    expect(creditedToDeductible(inv)).toBe(0);
  });

  it('is 0 before the insurer has settled the invoice', () => {
    const inv = invoice('eingereicht', 60, [{ charged_amount: 60, refund_amount: null }]);
    expect(creditedToDeductible(inv)).toBe(0);
  });
});

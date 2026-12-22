// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { roundCents, type InvoiceWithPositions } from '@selbstbehalt/shared';

/**
 * How much of the anerkannte amount the insurer credited against the Selbstbehalt
 * instead of paying it out. The rest of `self_paid_amount` is what it did not
 * recognise at all, so the two always add up. `0` until the invoice is settled.
 */
export function creditedToDeductible(
  invoice: Pick<InvoiceWithPositions, 'self_paid_amount' | 'positions' | 'status'>,
): number {
  if (invoice.status.submission !== 'erstattet') return 0;
  const notRecognised = invoice.positions.reduce(
    (sum, p) => sum + p.charged_amount - (p.refund_amount ?? 0),
    0,
  );
  return Math.max(0, roundCents(invoice.self_paid_amount - notRecognised));
}

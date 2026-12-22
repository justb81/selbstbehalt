// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { roundCents, type InvoiceWithPositions } from '@selbstbehalt/shared';

/** How a settled invoice splits up. `creditedToDeductible + notRecognised = selfPaid`. */
export interface SettlementAmounts {
  /** What the insurer recognised, before the Selbstbehalt. */
  recognised: number;
  /** What it transferred. */
  paidOut: number;
  /** What it credited against the Selbstbehalt instead of paying it out. */
  creditedToDeductible: number;
  /** What it did not recognise at all. */
  notRecognised: number;
  /** What is left with the user, as the server derived it (`self_paid_amount`). */
  selfPaid: number;
}

/** The amounts of a settled invoice, `null` while the insurer has not settled it. */
export function settlementAmounts(
  invoice: Pick<InvoiceWithPositions, 'self_paid_amount' | 'positions' | 'status'>,
): SettlementAmounts | null {
  if (invoice.status.submission !== 'erstattet') return null;
  const charged = invoice.positions.reduce((sum, p) => sum + p.charged_amount, 0);
  const recognised = roundCents(
    invoice.positions.reduce((sum, p) => sum + (p.refund_amount ?? 0), 0),
  );
  const notRecognised = roundCents(charged - recognised);
  return {
    recognised,
    paidOut: roundCents(charged - invoice.self_paid_amount),
    creditedToDeductible: Math.max(0, roundCents(invoice.self_paid_amount - notRecognised)),
    notRecognised,
    selfPaid: invoice.self_paid_amount,
  };
}

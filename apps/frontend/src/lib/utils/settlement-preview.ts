// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// What becomes of the amount the insurer recognised, shown while it is being entered
// (docs/architecture.md §5.2). The saved figures come from the server, which settles all
// invoices of a person in the order of their statements. This preview assumes that the
// statement at hand is the latest one, which holds for a first entry.

import {
  leistungsjahrOf,
  roundCents,
  type InvoicePosition,
  type InvoiceWithPositions,
} from '@selbstbehalt/shared';

import { aggregateByYear } from './guenstiger-pruefung.js';
import { referenceLeistungsjahr } from './today-tasks.js';

export interface SettlementPreview {
  /** Credited against the Selbstbehalt instead of being paid out. */
  credited: number;
  /** Transferred to the user. */
  paidOut: number;
  /** The Leistungsjahr the bar describes — the one carrying most of the invoice. */
  year: number;
  /** How much of that year's Selbstbehalt is used up once this statement is in. */
  deductibleUsed: number;
}

export function previewSettlement({
  invoice,
  refunds,
  history,
  selfRetention,
}: {
  invoice: InvoiceWithPositions;
  /** The recognised amount per position, as it would be saved. */
  refunds: readonly Pick<InvoicePosition, 'id' | 'refund_amount'>[];
  /** All invoices of the person; the one being settled is left out of the sums. */
  history: readonly InvoiceWithPositions[];
  /** Yearly Selbstbehalt of the person. */
  selfRetention: number;
}): SettlementPreview {
  const settledBefore = new Map(
    aggregateByYear(history.filter((other) => other.id !== invoice.id)).map((row) => [
      row.year,
      row.alreadyReimbursed,
    ]),
  );
  const refundOf = new Map(refunds.map((row) => [row.id, row.refund_amount ?? 0]));
  const recognised = new Map<number, number>();
  for (const position of invoice.positions) {
    const year = leistungsjahrOf(position.treatment_date);
    recognised.set(year, (recognised.get(year) ?? 0) + (refundOf.get(position.id) ?? 0));
  }

  let credited = 0;
  let total = 0;
  for (const [year, amount] of recognised) {
    credited += Math.min(amount, Math.max(0, selfRetention - (settledBefore.get(year) ?? 0)));
    total += amount;
  }

  const year = referenceLeistungsjahr(invoice.positions, invoice.invoice_date);
  return {
    credited: roundCents(credited),
    paidOut: roundCents(total - credited),
    year,
    deductibleUsed: roundCents(
      Math.min(selfRetention, (settledBefore.get(year) ?? 0) + (recognised.get(year) ?? 0)),
    ),
  };
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * The amounts behind „Abrechnung eintragen" (`InvoiceRefundForm`).
 *
 * The insurer's Leistungsabrechnung usually states **one amount per invoice**, while the
 * data model stores the recognised amount per position: the Leistungsjahr, which drives
 * Selbstbehalt and Günstigerprüfung, hangs on each position's `treatment_date`. The form
 * therefore edits one set of rows. Entering the total spreads it over them, and an
 * itemised statement can still be entered line by line.
 */
import { roundCents, type InvoicePosition, type InvoiceWithPositions } from '@selbstbehalt/shared';

import { distributeCentsProportionally } from './proportional-cents';

/** Whether a first statement is entered or a stored one corrected. */
export type RefundFormMode = 'create' | 'edit';

/** One position with the amount the insurer recognised for it. */
export type RefundRow = {
  id: string;
  goae_number: string;
  description: string | null;
  charged_amount: number;
  eligible_amount: number | null;
  refund_amount: number;
};

/** Default for one position: the stored amount when editing, else the tariff estimate. */
export function defaultPositionRefund(p: InvoicePosition, mode: RefundFormMode): number {
  const estimate = p.eligible_amount ?? p.charged_amount;
  return mode === 'edit' ? (p.refund_amount ?? estimate) : estimate;
}

/** The per-position rows, pre-filled per {@link defaultPositionRefund}. */
export function buildRefundRows(invoice: InvoiceWithPositions, mode: RefundFormMode): RefundRow[] {
  return invoice.positions.map((p) => ({
    id: p.id,
    goae_number: p.goae_number,
    description: p.description ?? null,
    charged_amount: p.charged_amount,
    eligible_amount: p.eligible_amount ?? null,
    refund_amount: defaultPositionRefund(p, mode),
  }));
}

/** What the insurer recognised in total. */
export function refundTotal(rows: readonly RefundRow[]): number {
  return roundCents(rows.reduce((sum, row) => sum + row.refund_amount, 0));
}

/**
 * Spreads the total of a statement over the positions, cent-exact. The weights are the
 * tariff estimates, or the charged amounts where the tariff yields nothing, or all alike
 * when both are zero. A total that is already the sum of the rows leaves them alone, so
 * saving an unchanged statement keeps amounts that were entered line by line.
 */
export function spreadRefund(rows: readonly RefundRow[], total: number): RefundRow[] {
  if (roundCents(total) === refundTotal(rows)) return [...rows];
  const eligible = rows.map((row) => Math.max(0, row.eligible_amount ?? 0));
  const weights = eligible.some((weight) => weight > 0)
    ? eligible
    : rows.map((row) => row.charged_amount);
  const parts = distributeCentsProportionally(roundCents(total), weights);
  return rows.map((row, i) => ({ ...row, refund_amount: parts[i]! }));
}

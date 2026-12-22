// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * The amount a fee schedule yields for a position (Basis × Faktor × Anzahl) and
 * whether the amount charged on the invoice line agrees with it. A deviation is
 * either a misread digit or a billing error — both are worth a second look
 * (docs/architecture.md §8.3).
 */

import { formatEur, roundCents } from '@selbstbehalt/shared';

/** The figures of one position the amount check works on. */
export interface AmountFigures {
  /** 1.0× fee (Einfachsatz) in EUR. */
  baseAmount: number;
  /** Steigerungsfaktor. */
  multiplier: number;
  /** Anzahl. */
  quantity: number;
  /** Amount charged on the line, in EUR. */
  chargedAmount: number;
}

/**
 * Shares of the full fee an invoice may legally state: 100 %, or the reduced fee
 * for inpatient treatment — by 25 %, for Belegärzte and external practitioners by
 * 15 % (§6a GOÄ, §7 GOZ). Invoices apply the reduction either per line or once at
 * the end; only the former reaches this check.
 */
const FEE_SHARES = [1, 0.75, 0.85];

/** Basis × Faktor × Anzahl, rounded to cents. */
export function calculateAmount(baseAmount: number, multiplier: number, quantity: number): number {
  return roundCents(baseAmount * multiplier * quantity);
}

/**
 * Whether the charged amount agrees with the fee schedule. Returns `true` when
 * there is nothing to compare: no fee in the table (percentage surcharges such as
 * GOÄ 5298 carry `baseAmount` 0) or no amount on the line.
 *
 * The tolerance covers the two ways invoices round. The table holds the 1.0× fee
 * rounded to cents while §5 GOÄ/GOZ multiply the unrounded one, so each single fee
 * may be off by half a cent × Faktor, plus half a cent for its own rounding.
 */
export function amountMatchesFee(figures: AmountFigures): boolean {
  const { baseAmount, multiplier, quantity, chargedAmount } = figures;
  const fee = baseAmount * multiplier * quantity;
  if (!(fee > 0) || !(chargedAmount > 0)) return true;
  const tolerance = quantity * (0.005 * multiplier + 0.005) + 1e-6;
  return FEE_SHARES.some((share) => Math.abs(chargedAmount - fee * share) <= tolerance);
}

/** A Steigerungsfaktor as written on an invoice, e.g. `2.3` → `2,3`. */
export function formatFactor(factor: number): string {
  return factor.toLocaleString('de-DE', { maximumFractionDigits: 4 });
}

/** German explanation of a deviation, e.g. "… 5,83 € × 2,3 ergeben 13,41 €." */
export function amountMismatchReason(figures: AmountFigures): string {
  const { baseAmount, multiplier, quantity, chargedAmount } = figures;
  const factors = [
    formatEur(baseAmount),
    formatFactor(multiplier),
    ...(quantity === 1 ? [] : [quantity.toLocaleString('de-DE')]),
  ].join('\u00a0×\u00a0'); // keeps the calculation on one line
  const calculated = formatEur(calculateAmount(baseAmount, multiplier, quantity));
  return `Betrag ${formatEur(chargedAmount)} passt nicht zur Ziffer: ${factors} ergeben ${calculated}.`;
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * What the review screen puts in front of the user (docs/architecture.md §6.1): the few
 * things that need a look, instead of every field that was read.
 */
import { isNonScheduleCategory } from '@selbstbehalt/shared';
import { amountMatchesFee, calculateAmount } from '@selbstbehalt/fee-rules';

import { DEFAULT_CONFIDENCE_THRESHOLD, type ScanResult } from '../ocr/scan-flow';
import type { ReviewPositionRow } from './invoice-review-types';

/** Read, but with so little certainty that the user should compare it with the paper. */
export function isUncertain(pos: ReviewPositionRow): boolean {
  return pos.confidence < DEFAULT_CONFIDENCE_THRESHOLD;
}

/** Whether a position needs a look: it breaks a rule, is unchecked or uncertainly read. */
export function needsAttention(pos: ReviewPositionRow): boolean {
  return pos.is_valid !== true || isUncertain(pos);
}

/**
 * What the position costs by the fee schedule: Basis × Faktor × Anzahl. Categories
 * without a fee schedule (Auslagenersatz, Arznei-/Hilfsmittel) have no Faktor.
 */
export function calculatedAmountOf(pos: ReviewPositionRow): number {
  const multiplier = isNonScheduleCategory(pos.goae_category) ? 1 : pos.multiplier || 0;
  return calculateAmount(pos.base_amount || 0, multiplier, pos.quantity || 0);
}

/** Whether the Betrag deviates from Basis × Faktor × Anzahl (§8.3). */
export function hasAmountMismatch(pos: ReviewPositionRow): boolean {
  return (
    !isNonScheduleCategory(pos.goae_category) &&
    !amountMatchesFee({
      baseAmount: pos.base_amount,
      multiplier: pos.multiplier,
      quantity: pos.quantity,
      chargedAmount: pos.charged_amount,
    })
  );
}

export interface ReviewSummary {
  /** Nothing about the positions and their sum needs a look. */
  ok: boolean;
  title: string;
  text: string;
}

/** The answer the review of a scan starts with. */
export function summarizeReview(options: {
  positions: readonly ReviewPositionRow[];
  /** Rechnungsbetrag − Σ positions; `0` when both agree or no total is stated. */
  totalGap: number;
  /** Whether the invoice itself states a total to compare with. */
  totalStated: boolean;
  /** The page as a whole was hard to read. */
  lowConfidence: boolean;
}): ReviewSummary {
  const { positions, totalGap, totalStated, lowConfidence } = options;
  const count = positions.length;
  const open = positions.filter(needsAttention).length;
  const passing = count - open;

  if (count === 0) {
    return {
      ok: false,
      title: 'Keine Positionen erkannt',
      text: 'Der Rechnungsbetrag allein reicht, Positionen sind optional.',
    };
  }
  if (lowConfidence) {
    return {
      ok: false,
      title: 'Bitte alles prüfen',
      text: 'Die Rechnung war schwer zu lesen. Es können mehrere Angaben falsch sein.',
    };
  }
  if (open > 0) {
    const verb = open === 1 ? 'fällt' : 'fallen';
    return {
      ok: false,
      title: count === 1 ? 'Die Position fällt auf' : `${open} von ${count} Positionen ${verb} auf`,
      text:
        passing === 0 ? '' : passing === 1 ? 'Die andere passt.' : `Die übrigen ${passing} passen.`,
    };
  }
  const title = count === 1 ? 'Die Position passt' : `${count} Positionen passen`;
  if (totalGap !== 0) return { ok: false, title, text: 'Nur die Summe stimmt nicht.' };
  return {
    ok: true,
    title,
    text: totalStated
      ? 'Die Summe stimmt mit dem Rechnungsbetrag überein.'
      : 'Ein Rechnungsbetrag zum Vergleichen wurde nicht erkannt.',
  };
}

/** Too little was read to be worth a review: neither a position nor a total. */
export function isUnreadable({ parsed }: Pick<ScanResult, 'parsed'>): boolean {
  return parsed.positions.length === 0 && parsed.printedTotal === null;
}

const andList = new Intl.ListFormat('de', { type: 'conjunction' });

/** Says about an unreadable invoice what little was recognised. */
export function describeUnreadable({ parsed }: Pick<ScanResult, 'parsed'>): string {
  const found: string[] = [];
  if (parsed.providerName) found.push('die Praxis');
  if (parsed.invoiceDate) found.push('das Datum');
  if (parsed.invoiceNumber) found.push('die Nummer');
  if (found.length === 0) return 'Es sind weder Positionen noch ein Betrag zu erkennen.';
  const verb = found.length === 1 ? 'ist' : 'sind';
  return `Erkannt ${verb} nur ${andList.format(found)}, weder Positionen noch ein Betrag.`;
}

/** The parts of the Rechnungskopf that have to be filled in and were not read. */
export function missingHeaderFields({ parsed }: Pick<ScanResult, 'parsed'>): string[] {
  const missing: string[] = [];
  if (!parsed.providerName) missing.push('Leistungserbringer');
  if (!parsed.invoiceDate) missing.push('Rechnungsdatum');
  if (parsed.printedTotal === null && parsed.positions.length === 0) {
    missing.push('Rechnungsbetrag');
  }
  return missing;
}

/** Selects a `0` nobody typed when its field is entered, so that typing replaces it. */
export function selectZero(event: FocusEvent): void {
  const input = event.currentTarget as HTMLInputElement;
  if (Number(input.value) === 0) input.select();
}

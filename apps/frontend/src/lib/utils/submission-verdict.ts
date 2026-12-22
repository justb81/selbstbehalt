// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Günstigerprüfung in the words of the submission page (docs/architecture.md §5.2,
// §8.5): submit this invoice or keep it? The verdict is the one of the invoice's
// Leistungsjahr and comes from the radar, i.e. from the engine. Nothing is decided here.

import {
  formatEur,
  insuredPersonLabel,
  leistungsjahrOf,
  type InsuredPerson,
  type InvoiceWithPositions,
} from '@selbstbehalt/shared';

import { isNonReimbursable } from './reimbursability.js';
import type { SBRadar } from './selbstbehalt-radar.js';
import { count, isWorthSubmitting, referenceLeistungsjahr } from './today-tasks.js';

/** What the engine weighed up for the whole year, in EUR. */
export interface VerdictCalculation {
  /** Reimbursement left after the Selbstbehalt. */
  payout: number;
  /** Premium refund lost by submitting. */
  lostRefund: number;
  /** `payout − lostRefund`. */
  benefit: number;
}

export interface SubmissionVerdict {
  title: string;
  text: string;
  /** Submitting costs more than it brings: keeping the invoice is the suggestion. */
  keep: boolean;
  /** Only where there is something to weigh up. */
  calculation: VerdictCalculation | null;
}

/**
 * The person's other invoices of the same Leistungsjahr that are checked, reimbursable
 * and not submitted yet. Once the year's Selbstbehalt is used up they are worth money.
 */
export function submittableSiblings(
  invoice: InvoiceWithPositions,
  history: readonly InvoiceWithPositions[],
): InvoiceWithPositions[] {
  const yearOf = (i: InvoiceWithPositions) => referenceLeistungsjahr(i.positions, i.invoice_date);
  const year = yearOf(invoice);
  return history.filter(
    (other) =>
      other.id !== invoice.id &&
      other.insured_person_id === invoice.insured_person_id &&
      other.status.review === 'geprüft' &&
      other.status.submission === 'nicht_eingereicht' &&
      (other.eligible_amount ?? 0) > 0 &&
      yearOf(other) === year,
  );
}

/** Which invoices the year's sum consists of, `null` when it is just this one. */
function basis(
  invoice: InvoiceWithPositions,
  history: readonly InvoiceWithPositions[],
  person: string,
  year: number,
): string | null {
  const counted = history.some(
    (other) =>
      other.id !== invoice.id &&
      other.status.review === 'geprüft' &&
      other.positions.some((position) => leistungsjahrOf(position.treatment_date) === year),
  );
  if (!counted) return null;
  const open = submittableSiblings(invoice, history).length;
  const all = `Gerechnet mit allen Rechnungen von ${person} aus ${year}.`;
  if (open === 0) return all;
  return `${all} ${count(open, 'andere ist', 'andere sind')} noch nicht eingereicht.`;
}

export function submissionVerdict({
  invoice,
  radar,
  insuredPerson,
  history,
}: {
  invoice: InvoiceWithPositions;
  /** The radar of the invoice's Leistungsjahr, `null` when it could not be computed. */
  radar: SBRadar | null;
  insuredPerson: InsuredPerson | null;
  history: readonly InvoiceWithPositions[];
}): SubmissionVerdict {
  const verdict = (
    title: string,
    text: string | null,
    { keep = false, calculation = null }: Partial<SubmissionVerdict> = {},
  ): SubmissionVerdict => ({ title, text: text ?? '', keep, calculation });

  if (isNonReimbursable(invoice)) {
    return verdict('Nichts zu erstatten', 'Der Tarif sieht hierfür keine Erstattung vor.', {
      keep: true,
    });
  }
  if (!radar || !insuredPerson) {
    return verdict(
      'Lohnt sich Einreichen?',
      'Das lässt sich gerade nicht sagen, weil nicht alle Daten geladen wurden.',
    );
  }

  const person = insuredPersonLabel(insuredPerson);
  const { year } = radar;
  const hasLadder = insuredPerson.bre_structure != null;

  if (radar.state === 'bereits_gebrochen') {
    const lost = hasLadder ? ` Die Rückerstattung für ${year} ist ohnehin weg.` : '';
    return verdict('Einreichen lohnt sich', `Der Selbstbehalt ${year} ist aufgebraucht.${lost}`);
  }

  if (invoice.eligible_amount == null && !isWorthSubmitting(radar)) {
    return verdict(
      'Lohnt sich Einreichen?',
      'Für diese Rechnung ist keine Erstattung berechnet. Dazu müssen Tarif und Positionen erfasst sein.',
    );
  }

  if (radar.state === 'unter_sb') {
    const kept = hasLadder ? ', und die Rückerstattung bleibt' : '';
    return verdict(
      'Einreichen kostet nichts',
      `${person} liegt ${year} mit ${formatEur(radar.R_Y)} unter dem Selbstbehalt von ` +
        `${formatEur(radar.selbstbehalt)}. Die Kasse zahlt nichts aus${kept}.`,
    );
  }

  const keep = radar.state === 'sb_erreicht_unter_schwelle';
  return verdict(
    keep ? 'Lieber behalten' : 'Einreichen lohnt sich',
    basis(invoice, history, person, year),
    {
      keep,
      calculation: radar.gcp && {
        payout: radar.gcp.breakdown.refundAfterDeductible,
        lostRefund: radar.gcp.breakdown.lostBREValue_NPV,
        benefit: radar.gcp.netBenefitOfSubmitting,
      },
    },
  );
}

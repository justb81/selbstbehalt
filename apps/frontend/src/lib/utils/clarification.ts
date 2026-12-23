// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Klärung mit der Praxis (docs/architecture.md §5.2, §6.2): turns the flagged
// positions of an invoice into a short list of findings and into a text the user
// can send to the practice. Pure text assembly — nothing is sent from here, and the
// text is never stored (it would duplicate health data that the positions already hold).

import {
  formatDate,
  roundCents,
  splitFlagReasons,
  type InvoicePosition,
  type InvoiceStatus,
} from '@selbstbehalt/shared';

type FlaggedPosition = Pick<
  InvoicePosition,
  'goae_number' | 'goae_category' | 'charged_amount' | 'is_valid' | 'flag_reason'
>;

/** One thing to ask the practice about, across all positions it concerns. */
export interface ClarificationFinding {
  /** The reason as the check engine worded it. */
  reason: string;
  /** Ziffern of the positions concerned, in invoice order, without duplicates. */
  ziffern: string[];
  /** Fee schedule of the first position concerned (`GOÄ`, `GOZ`, …). */
  schedule: string | null;
  /** Sum charged for the positions concerned, in EUR. */
  amount: number;
}

/**
 * A position whose Ziffer was not recognised is a gap in the scan, not a question
 * for the practice — the user completes it in the edit form.
 */
const isReadingGap = (reason: string) => reason.startsWith('Keine GOÄ-Ziffer erkannt');

/**
 * The questions an invoice raises. Positions sharing a reason become one finding: a
 * cross-position rule flags every position involved, and a raised factor is often
 * applied to a whole series of Ziffern.
 */
export function clarificationFindings(
  positions: readonly FlaggedPosition[],
): ClarificationFinding[] {
  const byReason = new Map<string, ClarificationFinding>();
  for (const position of positions) {
    if (position.is_valid !== false) continue;
    for (const reason of splitFlagReasons(position.flag_reason)) {
      if (isReadingGap(reason)) continue;
      const finding = byReason.get(reason) ?? {
        reason,
        ziffern: [],
        schedule: position.goae_category ?? null,
        amount: 0,
      };
      if (position.goae_number && !finding.ziffern.includes(position.goae_number)) {
        finding.ziffern.push(position.goae_number);
      }
      finding.amount = roundCents(finding.amount + position.charged_amount);
      byReason.set(reason, finding);
    }
  }
  return [...byReason.values()];
}

/**
 * Whether the finding should be settled before money moves: the practice still owes
 * an answer, or there is something to ask and nobody has asked yet.
 */
export function shouldClarifyFirst(
  status: Pick<InvoiceStatus, 'clarification'>,
  findings: readonly ClarificationFinding[],
): boolean {
  return (
    status.clarification === 'in_klärung' ||
    (status.clarification === 'keine_rückfrage' && findings.length > 0)
  );
}

const listFormat = new Intl.ListFormat('de-DE', { type: 'conjunction' });

/** `Ziffer 5` / `Ziffern 5, 6 und 8`; empty when no Ziffer is known. */
export function zifferLabel(ziffern: readonly string[]): string {
  if (ziffern.length === 0) return '';
  return `${ziffern.length === 1 ? 'Ziffer' : 'Ziffern'} ${listFormat.format(ziffern)}`;
}

/** Where each fee schedule demands a written justification for a raised factor. */
const JUSTIFICATION_RULES: Record<string, string> = {
  GOÄ: ' (§ 12 Abs. 3 GOÄ)',
  GOZ: ' (§ 10 Abs. 3 GOZ)',
};

/**
 * Words a finding as a question to the practice. The engine's reasons are written for
 * the user of the app; the frequent ones are rephrased, the rest is already a plain
 * statement about the invoice and is passed on as it is.
 */
function toQuestion({ reason, ziffern, schedule }: ClarificationFinding): string {
  const label = zifferLabel(ziffern);

  const at = `${ziffern.length === 1 ? 'Bei' : 'Bei den'} ${label}`;

  const factor = /^Steigerungsfaktor (\S+) überschreitet den Regelhöchstsatz \S+ \([^)]*\)\.$/.exec(
    reason,
  );
  if (factor && label) {
    const rule = JUSTIFICATION_RULES[schedule ?? ''] ?? '';
    return `${at} steht Faktor ${factor[1]}. Ich finde dazu keine schriftliche Begründung${rule}.`;
  }

  const amount = /^Betrag (\S+\s€) passt nicht zur Ziffer: (.+) ergeben (\S+\s€)\.$/.exec(reason);
  if (amount && label) {
    return `${at} ist ein Betrag von ${amount[1]} berechnet. Ich komme auf ${amount[3]} (${amount[2]}).`;
  }

  const exclusion =
    /^Die Ziffern (\S+) und (\S+) sind nicht nebeneinander berechnungsfähig\.$/.exec(reason);
  if (exclusion) {
    return `Die Ziffern ${exclusion[1]} und ${exclusion[2]} sind beide berechnet. Laut ${schedule ?? 'Gebührenordnung'} sind sie nicht nebeneinander berechnungsfähig.`;
  }

  const unknown = /^Ziffer (\S+) ist in der (\S+)-Tabelle nicht bekannt\.$/.exec(reason);
  if (unknown) {
    return `Die Ziffer ${unknown[1]} finde ich nicht in der ${unknown[2]}. Welche Leistung ist gemeint?`;
  }

  return label && !/Ziffer|Position|Nummer/.test(reason) ? `${label}: ${reason}` : reason;
}

interface InvoiceReference {
  invoiceNumber: string | null | undefined;
  /** ISO date printed on the invoice. */
  invoiceDate: string;
}

/** `Ihrer Rechnung R-2026-042 vom 15.03.2026`. */
const yourInvoice = ({ invoiceNumber, invoiceDate }: InvoiceReference) =>
  ['Ihrer Rechnung', invoiceNumber, `vom ${formatDate(invoiceDate)}`].filter(Boolean).join(' ');

/**
 * Subject of the mail to the practice. It names no patient, because a subject is shown in
 * notifications and previews.
 */
export const clarificationSubject = (invoice: InvoiceReference): string =>
  `Rückfrage zu ${yourInvoice(invoice)}`;

export interface ClarificationTextInput extends InvoiceReference {
  findings: readonly ClarificationFinding[];
  /** The invoice is paid or its transfer is scheduled. */
  paid: boolean;
  /** Name of the treated person. */
  patientName: string | null;
  /** Who writes — the Versicherungsnehmer, to whom the invoice is addressed. */
  senderName: string | null;
}

/** The complete, editable text to the practice. */
export function clarificationText({
  invoiceNumber,
  invoiceDate,
  findings,
  paid,
  patientName,
  senderName,
}: ClarificationTextInput): string {
  const questions = findings.map(toQuestion);
  const invoice = [
    yourInvoice({ invoiceNumber, invoiceDate }),
    // Only when someone else is writing; otherwise the signature already says it.
    ...(patientName && senderName && patientName !== senderName ? [`für ${patientName}`] : []),
  ].join(' ');

  return [
    'Sehr geehrte Damen und Herren,',
    `ich habe ${questions.length === 1 ? 'eine Frage' : 'Fragen'} zu ${invoice}:`,
    ...(questions.length === 1 ? questions : questions.map((q, i) => `${i + 1}. ${q}`)),
    'Bitte schicken Sie mir eine korrigierte Rechnung oder eine kurze Erklärung. ' +
      (paid ? 'Die Zahlung habe ich bereits veranlasst.' : 'Bis dahin warte ich mit der Zahlung.'),
    ['Mit freundlichen Grüßen', senderName ?? patientName].filter(Boolean).join('\n'),
  ].join('\n\n');
}

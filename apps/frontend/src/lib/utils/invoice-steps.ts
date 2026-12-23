// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The invoice page's step list (docs/architecture.md §5.2): where one invoice stands on
// the way from the check to the insurer's statement, and the one thing to do next. The
// next step comes from `today-tasks.ts`, so the page asks for the same thing the start
// page and the list announced.
//
// Pure and deterministic: the reference day is injectable via the due options' `asOf`.

import {
  formatDate,
  formatEur,
  type InvoiceWithPositions,
  type Submission,
  type SubmissionChannel,
} from '@selbstbehalt/shared';

import { clarificationFindings } from './clarification.js';
import { classifyInvoiceDue, type PaymentDueOptions } from './payment-reminders.js';
import { isNonReimbursable } from './reimbursability.js';
import type { SBRadar } from './selbstbehalt-radar.js';
import { settlementAmounts } from './self-paid.js';
import {
  count,
  dueReason,
  isWorthSubmitting,
  nextEntry,
  radarForInvoice,
  type RadarLookup,
  type TodayReason,
} from './today-tasks.js';

export type InvoiceStepId = 'pruefung' | 'klaerung' | 'zahlung' | 'einreichung' | 'abrechnung';

/** What a button on the invoice page does. */
export type InvoiceAction =
  'pruefen' | 'fragen' | 'antwort' | 'bezahlen' | 'einreichen' | 'abrechnen';

export interface StepButton {
  action: InvoiceAction;
  label: string;
}

/** One line of the step list. */
export interface InvoiceStep {
  id: InvoiceStepId;
  /** The state in words, e.g. „Nicht bezahlt". */
  title: string;
  done: boolean;
  detail: TodayReason;
  /** Possible here, but not the next step; `null` where the main button does it. */
  button: StepButton | null;
}

export interface InvoiceSteps {
  steps: InvoiceStep[];
  /** The next step, `null` when there is nothing left to do. */
  primary: StepButton | null;
}

export interface InvoiceStepsInput {
  invoice: InvoiceWithPositions;
  /** `null` = none recorded, `undefined` = could not be loaded. */
  submission: Submission | null | undefined;
  dueOptions: PaymentDueOptions;
  radarOf: RadarLookup;
  /** The insurer still has to settle another invoice of the person's year. */
  awaitingOther: boolean;
}

const muted = (text: string): TodayReason => ({ text, tone: 'muted' });

function primaryButton(
  invoice: InvoiceWithPositions,
  dueOptions: PaymentDueOptions,
  radarOf: RadarLookup,
): StepButton | null {
  const entry = nextEntry(invoice, dueOptions, radarOf);
  const answer: StepButton = { action: 'antwort', label: 'Antwort eintragen' };
  if (entry && 'step' in entry) {
    switch (entry.step) {
      case 'pruefen':
        return { action: 'pruefen', label: 'Als geprüft markieren' };
      case 'klaeren':
        return invoice.status.clarification === 'in_klärung'
          ? answer
          : { action: 'fragen', label: 'Praxis fragen' };
      case 'bezahlen':
        return { action: 'bezahlen', label: invoice.iban ? 'Überweisen' : 'Als bezahlt markieren' };
      case 'einreichen':
        return { action: 'einreichen', label: 'Einreichen' };
    }
  }
  if (entry?.waitingFor === 'praxis') return answer;
  // Also while a late transfer is what the start page points out: the statement can
  // arrive first, and nothing else is left to do here.
  return invoice.status.submission === 'eingereicht'
    ? { action: 'abrechnen', label: 'Abrechnung eintragen' }
    : null;
}

function reviewStep({ status }: InvoiceWithPositions, findings: number): InvoiceStep {
  const done = status.review === 'geprüft';
  return {
    id: 'pruefung',
    title: done ? 'Geprüft' : 'Nicht geprüft',
    done,
    detail: muted(
      findings > 0 ? count(findings, 'Auffälligkeit', 'Auffälligkeiten') : 'Keine Auffälligkeiten',
    ),
    button: done ? null : { action: 'pruefen', label: 'Ist geprüft' },
  };
}

/** Only there when something is flagged or the practice has been asked. */
function clarificationStep({ status }: InvoiceWithPositions, findings: number): InvoiceStep[] {
  const askAgain: StepButton | null =
    findings > 0 ? { action: 'fragen', label: 'Erneut fragen' } : null;
  const step = (title: string, done: boolean, detail: TodayReason, button: StepButton | null) => [
    { id: 'klaerung' as const, title, done, detail, button },
  ];
  switch (status.clarification) {
    case 'keine_rückfrage':
      if (findings === 0) return [];
      return step(
        'Nicht geklärt',
        false,
        { text: 'Praxis noch nicht gefragt', tone: 'warning' },
        { action: 'fragen', label: 'Praxis fragen' },
      );
    case 'in_klärung':
      return step(
        'In Klärung',
        false,
        {
          text: status.asked_on
            ? `Praxis gefragt am ${formatDate(status.asked_on)}`
            : 'Praxis gefragt',
          tone: 'warning',
        },
        { action: 'antwort', label: 'Antwort eintragen' },
      );
    case 'geklärt':
      return step('Geklärt', true, muted('Antwort der Praxis liegt vor'), askAgain);
    case 'strittig':
      return step(
        'Strittig',
        true,
        { text: 'Die Praxis ändert nichts', tone: 'warning' },
        askAgain,
      );
  }
}

function paymentStep(invoice: InvoiceWithPositions, dueOptions: PaymentDueOptions): InvoiceStep {
  const { status } = invoice;
  const due = classifyInvoiceDue(invoice, dueOptions);
  const paidOn = formatDate(status.paid_on);
  const step = (title: string, done: boolean, detail: TodayReason): InvoiceStep => ({
    id: 'zahlung',
    title,
    done,
    detail,
    button:
      done || status.review === 'neu'
        ? null
        : { action: 'bezahlen', label: invoice.iban ? 'Überweisen' : 'Ist bezahlt' },
  });
  switch (due.state) {
    case 'bezahlt':
      return step('Bezahlt', true, muted(`Am ${paidOn}`));
    case 'terminiert':
      return step('Überweisung terminiert', true, muted(`Für den ${paidOn}`));
    case 'terminiert_spaet':
      return step('Überweisung terminiert', true, {
        text: `Für den ${paidOn}, fällig am ${formatDate(due.dueDate)}`,
        tone: 'warning',
      });
    default: {
      const reason = dueReason(due);
      return step('Nicht bezahlt', false, {
        ...reason,
        // The practice did not print a date; say so before someone relies on it.
        text: invoice.payment_due_date ? reason.text : `${reason.text} (Standardfrist)`,
      });
    }
  }
}

const CHANNEL_TEXT: Record<SubmissionChannel, string> = {
  app: 'über die App der Kasse',
  post: 'per Post',
  email: 'per E-Mail',
};

/** Whether submitting pays off, as one line. */
function outlookReason(
  invoice: InvoiceWithPositions,
  radar: SBRadar | null,
  awaitingOther: boolean,
): TodayReason {
  if (invoice.status.review === 'neu') return muted('Erst nach der Prüfung');
  if (isNonReimbursable(invoice)) return muted('Der Tarif erstattet hierfür nichts');
  if (!radar) return muted('Ob es sich lohnt, ist nicht bekannt');
  if (radar.state === 'bereits_gebrochen') {
    return { text: 'Selbstbehalt schon aufgebraucht', tone: 'positive' };
  }
  if (radar.state === 'ueber_schwelle') return { text: 'Einreichen lohnt sich', tone: 'positive' };
  if (awaitingOther) return muted('Eine andere Abrechnung ist noch offen');
  if (invoice.eligible_amount == null) return muted('Die Erstattung ist nicht bekannt');
  return muted(`Lohnt sich noch nicht, es fehlen ${formatEur(radar.restBisEinreichen)}`);
}

function submissionStep({
  invoice,
  submission,
  radarOf,
  awaitingOther,
}: InvoiceStepsInput): InvoiceStep {
  const { status } = invoice;
  if (status.submission === 'nicht_eingereicht') {
    const radar = radarForInvoice(invoice, radarOf);
    const worthIt = !isNonReimbursable(invoice) && isWorthSubmitting(radar);
    return {
      id: 'einreichung',
      title: 'Nicht eingereicht',
      done: false,
      detail: outlookReason(invoice, radar, awaitingOther),
      button:
        status.review === 'neu'
          ? null
          : { action: 'einreichen', label: worthIt ? 'Einreichen' : 'Ansehen' },
    };
  }
  const how = [
    submission?.submitted_at && `Am ${formatDate(submission.submitted_at)}`,
    submission?.submitted_via && CHANNEL_TEXT[submission.submitted_via],
  ].filter(Boolean);
  return {
    id: 'einreichung',
    title: 'Eingereicht',
    done: true,
    detail: muted(how.length > 0 ? how.join(' ') : 'Datum nicht bekannt'),
    // The server takes corrections only until the insurer has settled the invoice.
    button: status.submission === 'eingereicht' ? { action: 'einreichen', label: 'Ändern' } : null,
  };
}

/** Left out where the tariff pays nothing: no statement will ever come. */
function settlementStep(
  invoice: InvoiceWithPositions,
  submission: Submission | null | undefined,
): InvoiceStep[] {
  if (isNonReimbursable(invoice)) return [];
  const amounts = settlementAmounts(invoice);
  if (!amounts) {
    const submitted = invoice.status.submission === 'eingereicht';
    return [
      {
        id: 'abrechnung',
        title: 'Nicht abgerechnet',
        done: false,
        detail: muted(submitted ? 'Abrechnung der Kasse steht aus' : 'Kommt nach dem Einreichen'),
        button: submitted ? { action: 'abrechnen', label: 'Eintragen' } : null,
      },
    ];
  }
  const outcome =
    amounts.recognised === 0
      ? 'komplett abgelehnt'
      : amounts.paidOut > 0
        ? `${formatEur(amounts.paidOut)} ausgezahlt`
        : 'vom Selbstbehalt abgezogen';
  const text = submission?.refund_date
    ? `Am ${formatDate(submission.refund_date)}, ${outcome}`
    : outcome;
  return [
    {
      id: 'abrechnung',
      title: 'Abgerechnet',
      done: true,
      detail: { text, tone: amounts.recognised === 0 ? 'warning' : 'muted' },
      button: { action: 'abrechnen', label: 'Ändern' },
    },
  ];
}

/** The step list of one invoice and its next step. */
export function buildInvoiceSteps(input: InvoiceStepsInput): InvoiceSteps {
  const { invoice, submission, dueOptions, radarOf } = input;
  const findings = clarificationFindings(invoice.positions).length;
  const primary = primaryButton(invoice, dueOptions, radarOf);
  const steps = [
    reviewStep(invoice, findings),
    ...clarificationStep(invoice, findings),
    paymentStep(invoice, dueOptions),
    submissionStep(input),
    ...settlementStep(invoice, submission),
  ];
  return {
    primary,
    // One way to do a thing: what the main button does is not offered again in the list.
    steps: steps.map((step) =>
      step.button && step.button.action === primary?.action ? { ...step, button: null } : step,
    ),
  };
}

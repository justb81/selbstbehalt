// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The start page's task list (docs/architecture.md §5.2): turns the invoices into
// "what is there to do today". Every invoice contributes at most ONE entry — its next
// step — so the user works through an invoice instead of comparing status columns.
// Whether submitting is a step at all is decided by the Selbstbehalt radar, i.e. by
// the Günstigerprüfung engine, never by a second rule in here.
//
// Pure and deterministic: the reference day is injectable via `asOf`.

import {
  formatDate,
  formatEur,
  leistungsjahrOf,
  roundCents,
  type DateInput,
  type InsuredPerson,
  type InvoiceWithPositions,
} from '@selbstbehalt/shared';

import { clarificationFindings } from './clarification.js';
import { aggregateByYear, type GCP_YearAggregate } from './guenstiger-pruefung.js';
import {
  classifyInvoiceDue,
  type DueInvoice,
  type PaymentDueOptions,
} from './payment-reminders.js';
import { isNonReimbursable } from './reimbursability.js';
import { radarForPerson, type SBRadar } from './selbstbehalt-radar.js';

// ---------------------------------------------------------------------------
// Radar per person × Leistungsjahr
// ---------------------------------------------------------------------------

/** Settings of the Günstigerprüfung that the radar needs. */
export interface RadarOptions {
  discountRate: number;
  claimFreeProbability: number;
  asOf?: DateInput;
}

/** The radar of one insured person for one Leistungsjahr, `null` for an unknown person. */
export type RadarLookup = (insuredPersonId: string, year: number) => SBRadar | null;

/**
 * Radars for all given persons, computed from invoices that are already loaded. A year
 * without invoices is a real zero: the invoice list is complete by the time this runs.
 */
export function createRadarLookup(
  insuredPersons: readonly InsuredPerson[],
  invoices: readonly InvoiceWithPositions[],
  { discountRate, claimFreeProbability, asOf }: RadarOptions,
): RadarLookup {
  const byPerson = new Map<string, InvoiceWithPositions[]>();
  for (const invoice of invoices) {
    const own = byPerson.get(invoice.insured_person_id);
    if (own) own.push(invoice);
    else byPerson.set(invoice.insured_person_id, [invoice]);
  }
  const persons = new Map(
    insuredPersons.map((person) => [
      person.id,
      { person, years: aggregateByYear(byPerson.get(person.id) ?? []) },
    ]),
  );

  return (insuredPersonId, year) => {
    const entry = persons.get(insuredPersonId);
    if (!entry) return null;
    const { person, years } = entry;
    const row: GCP_YearAggregate | undefined = years.find((y) => y.year === year);
    return radarForPerson(
      person,
      { R_Y: row?.R_Y ?? 0, alreadyReimbursed: row?.alreadyReimbursed ?? 0 },
      year,
      { discountRate, claimFreeProbability },
      asOf,
    );
  };
}

/**
 * The one Leistungsjahr an invoice is listed under: the year with the largest share of
 * the billed amount (ties → the earlier year), else the year of the invoice date. Only
 * for showing an invoice once; amounts and tariff caps are computed per position.
 */
export function referenceLeistungsjahr(
  positions: Array<{ treatment_date?: string | null; charged_amount: number }>,
  invoiceDate: DateInput,
): number {
  const byYear = new Map<number, number>();
  for (const pos of positions) {
    if (!pos.treatment_date) continue;
    const year = leistungsjahrOf(pos.treatment_date);
    byYear.set(year, (byYear.get(year) ?? 0) + pos.charged_amount);
  }
  let best: number | null = null;
  let bestAmount = -1;
  for (const [year, amount] of [...byYear.entries()].sort((a, b) => a[0] - b[0])) {
    if (amount > bestAmount) {
      best = year;
      bestAmount = amount;
    }
  }
  return best ?? leistungsjahrOf(invoiceDate);
}

/** The radar that decides about submitting this invoice. */
export function radarForInvoice(
  invoice: InvoiceWithPositions,
  radarOf: RadarLookup,
): SBRadar | null {
  return radarOf(
    invoice.insured_person_id,
    referenceLeistungsjahr(invoice.positions, invoice.invoice_date),
  );
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/** The user's next step on an invoice. */
export type TodayStep = 'pruefen' | 'klaeren' | 'bezahlen' | 'einreichen';

/** Something the user has to do. */
export interface TodayTask {
  step: TodayStep;
  invoice: InvoiceWithPositions;
  /** Number of things the check engine flagged. */
  findings: number;
  /** Standing against the Zahlungsziel; `null` once the invoice is paid. */
  due: DueInvoice | null;
  /** The radar behind an `einreichen` task, `null` for every other step. */
  radar: SBRadar | null;
}

/** Who has to act before the invoice moves on. */
export type TodayWaitingFor = 'ueberweisung' | 'praxis' | 'versicherer';

/** Something that is running without the user. */
export interface TodayWaiting {
  waitingFor: TodayWaitingFor;
  invoice: InvoiceWithPositions;
}

export interface TodayOverview {
  /** Most urgent first. */
  tasks: TodayTask[];
  waiting: TodayWaiting[];
  /** Sum of the invoices whose next step is paying them, in EUR. */
  payableTotal: number;
}

/** States in which submitting pays off, so leaving the invoice unsubmitted costs money. */
export function isWorthSubmitting(radar: SBRadar | null): boolean {
  return radar?.state === 'ueber_schwelle' || radar?.state === 'bereits_gebrochen';
}

/** The one entry an invoice contributes: the user's next step, or what it is waiting for. */
export function nextEntry(
  invoice: InvoiceWithPositions,
  dueOptions: PaymentDueOptions,
  radarOf: RadarLookup,
): TodayTask | TodayWaiting | null {
  const { status } = invoice;
  const classified = classifyInvoiceDue(invoice, dueOptions);
  const due = status.payment === 'offen' ? classified : null;
  const findings = clarificationFindings(invoice.positions).length;
  const task = (step: TodayStep, radar: SBRadar | null = null): TodayTask => ({
    step,
    invoice,
    findings,
    due,
    radar,
  });

  if (status.review === 'neu') return task('pruefen');

  // The practice owes an answer. Once the payment reminder starts, the invoice comes
  // back: waiting any longer would let the Zahlungsziel pass.
  if (status.clarification === 'in_klärung') {
    return due && due.state !== 'offen' ? task('klaeren') : { waitingFor: 'praxis', invoice };
  }

  if (due) {
    return findings > 0 && status.clarification === 'keine_rückfrage'
      ? task('klaeren')
      : task('bezahlen');
  }

  if (status.submission === 'nicht_eingereicht' && !isNonReimbursable(invoice)) {
    const radar = radarForInvoice(invoice, radarOf);
    if (isWorthSubmitting(radar)) return task('einreichen', radar);
  }

  if (classified.state === 'terminiert_spaet') return { waitingFor: 'ueberweisung', invoice };
  if (status.submission === 'eingereicht') return { waitingFor: 'versicherer', invoice };
  return null;
}

const byProvider = (a: InvoiceWithPositions, b: InvoiceWithPositions) =>
  a.provider_name.localeCompare(b.provider_name, 'de') || a.id.localeCompare(b.id);

/** Unpaid invoices by Zahlungsziel, then — nothing expires there — what can be submitted. */
function byUrgency(a: TodayTask, b: TodayTask): number {
  if (a.due && b.due) {
    return a.due.dueDate.localeCompare(b.due.dueDate) || byProvider(a.invoice, b.invoice);
  }
  if (a.due || b.due) return a.due ? -1 : 1;
  return (
    a.invoice.invoice_date.localeCompare(b.invoice.invoice_date) || byProvider(a.invoice, b.invoice)
  );
}

const WAITING_ORDER: Record<TodayWaitingFor, number> = {
  ueberweisung: 0,
  praxis: 1,
  versicherer: 2,
};

function byWaiting(a: TodayWaiting, b: TodayWaiting): number {
  return (
    WAITING_ORDER[a.waitingFor] - WAITING_ORDER[b.waitingFor] ||
    a.invoice.invoice_date.localeCompare(b.invoice.invoice_date) ||
    byProvider(a.invoice, b.invoice)
  );
}

/** Everything the start page lists, in the order it lists it. */
export function buildTodayOverview(
  invoices: readonly InvoiceWithPositions[],
  dueOptions: PaymentDueOptions,
  radarOf: RadarLookup,
): TodayOverview {
  const tasks: TodayTask[] = [];
  const waiting: TodayWaiting[] = [];
  for (const invoice of invoices) {
    const entry = nextEntry(invoice, dueOptions, radarOf);
    if (!entry) continue;
    if ('step' in entry) tasks.push(entry);
    else waiting.push(entry);
  }
  return {
    tasks: tasks.sort(byUrgency),
    waiting: waiting.sort(byWaiting),
    payableTotal: roundCents(
      tasks
        .filter((task) => task.step === 'bezahlen')
        .reduce((sum, task) => sum + task.invoice.total_amount, 0),
    ),
  };
}

/**
 * Whether paying should lead straight on to submitting. Not when keeping the invoice is
 * the better choice (Selbstbehalt reached, Einreich-Schwelle not) and not when nothing
 * can be said about it because the person's tariff did not load.
 */
export function leadsToSubmission(invoice: InvoiceWithPositions, radarOf: RadarLookup): boolean {
  if (invoice.status.submission !== 'nicht_eingereicht' || isNonReimbursable(invoice)) return false;
  const radar = radarForInvoice(invoice, radarOf);
  return radar !== null && radar.state !== 'sb_erreicht_unter_schwelle';
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

/** One line about the state of an invoice; `tone` picks its colour. */
export interface TodayReason {
  text: string;
  tone: 'danger' | 'warning' | 'positive' | 'muted';
}

export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** How an unpaid invoice stands against its Zahlungsziel. */
export function dueReason({ state, days, dueDate }: DueInvoice): TodayReason {
  if (state === 'ueberfaellig') {
    return { text: `seit ${count(-days, 'Tag', 'Tagen')} fällig`, tone: 'danger' };
  }
  if (state === 'faellig_bald') {
    return {
      text: days === 0 ? 'heute fällig' : `fällig in ${count(days, 'Tag', 'Tagen')}`,
      tone: 'warning',
    };
  }
  return { text: `fällig am ${formatDate(dueDate)}`, tone: 'muted' };
}

/** Why the task is there, most important reason first. */
export function taskReasons({ step, invoice, findings, due, radar }: TodayTask): TodayReason[] {
  // For checking and clarifying, the Zahlungsziel only matters once it gets close.
  const pressing = due && due.state !== 'offen' ? [dueReason(due)] : [];
  const flagged: TodayReason = {
    text: count(findings, 'Auffälligkeit', 'Auffälligkeiten'),
    tone: 'warning',
  };
  switch (step) {
    case 'pruefen':
      return [findings > 0 ? flagged : { text: 'noch nicht geprüft', tone: 'muted' }, ...pressing];
    case 'klaeren':
      return [
        invoice.status.clarification === 'in_klärung'
          ? { text: 'Antwort der Praxis steht aus', tone: 'warning' }
          : flagged,
        ...pressing,
      ];
    case 'bezahlen':
      return due ? [dueReason(due)] : [];
    case 'einreichen':
      return [
        {
          text:
            radar?.state === 'bereits_gebrochen'
              ? 'Selbstbehalt schon aufgebraucht'
              : 'Einreichen lohnt sich',
          tone: 'positive',
        },
      ];
  }
}

/** What the entry is waiting for. */
export function waitingReason({ waitingFor, invoice }: TodayWaiting): TodayReason {
  const { asked_on, paid_on } = invoice.status;
  switch (waitingFor) {
    case 'ueberweisung':
      return {
        text: `Überweisung erst am ${formatDate(paid_on)}, nach dem Zahlungsziel`,
        tone: 'warning',
      };
    case 'praxis':
      return {
        text: asked_on ? `Praxis gefragt am ${formatDate(asked_on)}` : 'Praxis gefragt',
        tone: 'muted',
      };
    case 'versicherer':
      return { text: 'Abrechnung offen', tone: 'muted' };
  }
}

/** The task as a sentence, for the highlighted entry on top. */
export function taskTitle({ step, invoice }: TodayTask): string {
  const provider = invoice.provider_name;
  switch (step) {
    case 'pruefen':
      return `Rechnung von ${provider} prüfen`;
    case 'klaeren':
      return invoice.status.clarification === 'in_klärung'
        ? `Bei ${provider} nachhaken`
        : `Auffälligkeit mit ${provider} klären`;
    case 'bezahlen':
      return `${provider} bezahlen`;
    case 'einreichen':
      return `Rechnung von ${provider} einreichen`;
  }
}

/** Whether the insurer still has to settle something of this person from this year. */
export function awaitsSettlement(
  invoices: readonly InvoiceWithPositions[],
  insuredPersonId: string,
  year: number,
): boolean {
  return invoices.some(
    (invoice) =>
      invoice.insured_person_id === insuredPersonId &&
      invoice.status.submission === 'eingereicht' &&
      referenceLeistungsjahr(invoice.positions, invoice.invoice_date) === year,
  );
}

/**
 * Answer to "Lohnt sich Einreichen?" for one person and year. While a submission is being
 * settled there is no "noch nicht": the outcome may use up the Selbstbehalt.
 */
export function submissionOutlook(radar: SBRadar, awaitingSettlement: boolean): string {
  if (radar.state === 'bereits_gebrochen') return 'ja, Selbstbehalt aufgebraucht';
  if (radar.state === 'ueber_schwelle') return 'ja';
  if (awaitingSettlement) return 'Abrechnung offen';
  if (radar.gcpThreshold === 0) return 'ab der ersten Rechnung';
  return `noch nicht, es fehlen ${formatEur(radar.restBisEinreichen)}`;
}

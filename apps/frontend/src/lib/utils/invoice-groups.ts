// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The invoice list's sections (docs/architecture.md §5.2). The first two are the start
// page's tasks and running entries, taken from `today-tasks.ts`, so the list and „Heute"
// can never disagree about an invoice. The other two hold what needs nobody any more:
// paid but deliberately not submitted, and finished.
//
// Pure and deterministic: the reference day is injectable via the due options' `asOf`.

import {
  insuredPersonLabel,
  PROVIDER_TYPE_LABELS,
  roundCents,
  toCalendarDate,
  type InsuredPerson,
  type InvoiceWithPositions,
} from '@selbstbehalt/shared';

import type { PaymentDueOptions } from './payment-reminders.js';
import { isNonReimbursable } from './reimbursability.js';
import {
  buildTodayOverview,
  taskReasons,
  waitingReason,
  type RadarLookup,
  type TodayReason,
  type TodayTask,
} from './today-tasks.js';

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/** The sections in the order they are listed. */
export type InvoiceGroupKey = 'zu_tun' | 'laeuft' | 'nicht_eingereicht' | 'abgeschlossen';

export const INVOICE_GROUP_LABELS: Record<InvoiceGroupKey, string> = {
  zu_tun: 'Zu tun',
  laeuft: 'Läuft gerade',
  nicht_eingereicht: 'Bezahlt, nicht eingereicht',
  abgeschlossen: 'Abgeschlossen',
};

export interface InvoiceGroupEntry {
  invoice: InvoiceWithPositions;
  /** Second line of the row; `null` when there is nothing to add. */
  note: TodayReason | null;
}

export interface InvoiceGroup {
  key: InvoiceGroupKey;
  entries: InvoiceGroupEntry[];
  /** Sum of the invoice amounts in EUR. */
  total: number;
}

const TONE_RANK: Record<TodayReason['tone'], number> = {
  danger: 0,
  warning: 1,
  positive: 2,
  muted: 3,
};

/** The step as a word, `null` where the reason already names it. */
function stepWord({ step, invoice, findings, radar }: TodayTask): string | null {
  switch (step) {
    case 'pruefen':
      return findings > 0 ? 'Prüfen' : null;
    case 'klaeren':
      return invoice.status.clarification === 'in_klärung' ? 'Nachhaken' : 'Klären';
    case 'bezahlen':
      return 'Bezahlen';
    case 'einreichen':
      return radar?.state === 'bereits_gebrochen' ? 'Einreichen' : null;
  }
}

/** Step and reasons in one line, in the colour of the most serious reason. */
function taskNote(task: TodayTask): TodayReason {
  const reasons = taskReasons(task);
  const text = [stepWord(task), ...reasons.map((reason) => reason.text)].filter(Boolean).join(', ');
  const [worst] = reasons.toSorted((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]);
  return { text: text.charAt(0).toUpperCase() + text.slice(1), tone: worst?.tone ?? 'muted' };
}

const numberOf = (invoice: InvoiceWithPositions): string | null =>
  invoice.invoice_number ? `Nr. ${invoice.invoice_number}` : null;

function restNote(invoice: InvoiceWithPositions, outcome: string | null): TodayReason | null {
  const text = [outcome, numberOf(invoice)].filter(Boolean).join(' · ');
  return text === '' ? null : { text, tone: 'muted' };
}

const newestFirst = (a: InvoiceGroupEntry, b: InvoiceGroupEntry) =>
  b.invoice.invoice_date.localeCompare(a.invoice.invoice_date) ||
  a.invoice.provider_name.localeCompare(b.invoice.provider_name, 'de');

/**
 * Sorts the invoices into the sections and leaves out empty ones. `invoices` has to be the
 * complete list even when only a part is shown: whether submitting pays off depends on all
 * invoices of the year, so the restriction comes in separately as `matches`.
 */
export function groupInvoices(
  invoices: readonly InvoiceWithPositions[],
  dueOptions: PaymentDueOptions,
  radarOf: RadarLookup,
  matches: (invoice: InvoiceWithPositions) => boolean = () => true,
): InvoiceGroup[] {
  const { tasks, waiting } = buildTodayOverview(invoices, dueOptions, radarOf);
  const sections: Record<InvoiceGroupKey, InvoiceGroupEntry[]> = {
    zu_tun: tasks.map((task) => ({ invoice: task.invoice, note: taskNote(task) })),
    laeuft: waiting.map((entry) => ({ invoice: entry.invoice, note: waitingReason(entry) })),
    nicht_eingereicht: [],
    abgeschlossen: [],
  };

  const listed = new Set([...tasks, ...waiting].map((entry) => entry.invoice.id));
  for (const invoice of invoices) {
    if (listed.has(invoice.id)) continue;
    if (invoice.status.submission === 'erstattet') {
      sections.abgeschlossen.push({ invoice, note: restNote(invoice, 'Erstattet') });
    } else if (isNonReimbursable(invoice)) {
      sections.abgeschlossen.push({ invoice, note: restNote(invoice, 'Nicht erstattungsfähig') });
    } else {
      sections.nicht_eingereicht.push({ invoice, note: restNote(invoice, null) });
    }
  }
  sections.nicht_eingereicht.sort(newestFirst);
  sections.abgeschlossen.sort(newestFirst);

  return (Object.keys(sections) as InvoiceGroupKey[])
    .map((key) => {
      const entries = sections[key].filter((entry) => matches(entry.invoice));
      const total = entries.reduce((sum, entry) => sum + entry.invoice.total_amount, 0);
      return { key, entries, total: roundCents(total) };
    })
    .filter((group) => group.entries.length > 0);
}

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

export interface InvoiceFilter {
  /** Natural person (`persons.id`), across all contracts they are insured on. */
  personId: string | null;
  /** Practice (`providers.id`). */
  providerId: string | null;
  /** Billing service (`billing_services.id`). */
  billingServiceId: string | null;
  /** Year of the invoice date — the date the row shows, not the Leistungsjahr. */
  year: number | null;
  query: string;
}

export const NO_FILTER: InvoiceFilter = {
  personId: null,
  providerId: null,
  billingServiceId: null,
  year: null,
  query: '',
};

export function isFiltered({ query, ...ids }: InvoiceFilter): boolean {
  return query.trim() !== '' || Object.values(ids).some((value) => value !== null);
}

const yearOf = (invoice: InvoiceWithPositions): number =>
  toCalendarDate(invoice.invoice_date).getFullYear();

/** The years the invoices are dated in, latest first. */
export function invoiceYears(invoices: readonly InvoiceWithPositions[]): number[] {
  return [...new Set(invoices.map(yearOf))].sort((a, b) => b - a);
}

/** The filter as a predicate; the query looks at practice, its kind, payee and invoice number. */
export function invoiceMatcher(
  filter: InvoiceFilter,
  insuredPersons: readonly InsuredPerson[],
): (invoice: InvoiceWithPositions) => boolean {
  const personOf = new Map(insuredPersons.map((ip) => [ip.id, ip.person_id]));
  const query = filter.query.trim().toLocaleLowerCase('de');
  return (invoice) => {
    if (filter.personId !== null && personOf.get(invoice.insured_person_id) !== filter.personId) {
      return false;
    }
    if (filter.providerId !== null && invoice.provider_id !== filter.providerId) return false;
    if (
      filter.billingServiceId !== null &&
      invoice.billing_service_id !== filter.billingServiceId
    ) {
      return false;
    }
    if (filter.year !== null && yearOf(invoice) !== filter.year) return false;
    if (query === '') return true;
    return [
      invoice.provider_name,
      invoice.payee_name,
      invoice.invoice_number,
      invoice.provider_type && PROVIDER_TYPE_LABELS[invoice.provider_type],
    ].some((text) => text?.toLocaleLowerCase('de').includes(query));
  };
}

// ---------------------------------------------------------------------------
// Persons
// ---------------------------------------------------------------------------

/** A natural person as the list names them. */
export interface ListPerson {
  /** `persons.id` */
  id: string;
  name: string;
  /** The first name where it tells the household apart, else the full name. */
  shortName: string;
  /** One or two letters for narrow screens. */
  initials: string;
}

const isUnique = <T>(value: T, index: number, all: T[]) => all.indexOf(value) === index;

/** The first names where they tell everyone apart, else the full names, in the given order. */
export function shortNames(names: readonly string[]): string[] {
  const firstNames = names.map((name) => name.split(/\s+/)[0] ?? name);
  // „Muster, Anna" puts the family name first, which would tell nobody apart.
  return firstNames.every(isUnique) && firstNames.every((name) => !name.endsWith(','))
    ? firstNames
    : [...names];
}

/**
 * Everyone who is insured somewhere, by name — also those without an invoice yet. Someone
 * insured on two contracts is one person here.
 */
export function listPersons(insuredPersons: readonly InsuredPerson[]): ListPerson[] {
  const names = new Map(insuredPersons.map((ip) => [ip.person_id, insuredPersonLabel(ip)]));
  const persons = [...names].sort(([, a], [, b]) => a.localeCompare(b, 'de'));

  const short = shortNames(persons.map(([, name]) => name));
  const letters = short.map((name) => name.slice(0, 1).toLocaleUpperCase('de'));

  return persons.map(([id, name], i) => ({
    id,
    name,
    shortName: short[i] ?? name,
    initials: letters.every(isUnique) ? (letters[i] ?? '') : (short[i] ?? name).slice(0, 2),
  }));
}

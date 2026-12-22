// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Everything the invoice page and its two forms (Einreichen, Abrechnung eintragen) need
// around one invoice. Only the invoice itself is required. Whatever else is missing is
// marked as unknown, so a page can still show and change the invoice, but never passes a
// gap off as "nothing there" (issue #381).

import type { InsuredPerson, InvoiceWithPositions, Submission } from '@selbstbehalt/shared';

import { settledTuple } from '#lib/utils/partial-load.js';
import { ApiError } from './errors.js';
import { api } from './index.js';
import { loadInvoiceHistory } from './invoice-form-data.js';

export interface InvoiceContext {
  invoice: InvoiceWithPositions;
  /** `null` = could not be loaded. */
  insuredPerson: InsuredPerson | null;
  /** Birth date of the treated person, `null` when unknown. */
  birthDate: string | null;
  /** All invoices of the person, this one included; `null` = could not be loaded. */
  history: InvoiceWithPositions[] | null;
  /** `null` = none recorded, `undefined` = could not be loaded. */
  submission: Submission | null | undefined;
  /** Something around the invoice could not be loaded. */
  incomplete: boolean;
}

async function loadSubmission(invoice: InvoiceWithPositions): Promise<Submission | null> {
  if (invoice.status.submission === 'nicht_eingereicht') return null;
  try {
    return await api.invoices.getSubmission(invoice.id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

async function loadPerson(insuredPersonId: string) {
  const insuredPerson = await api.insured.get(insuredPersonId);
  // Only age-bound tariff limits need the birth date; the engine copes without it.
  const person = await api.persons.get(insuredPerson.person_id).catch(() => null);
  return { insuredPerson, birthDate: person?.birth_date ?? null, incomplete: person === null };
}

/** Rejects only when the invoice itself cannot be loaded. */
export async function loadInvoiceContext(invoiceId: string): Promise<InvoiceContext> {
  const invoice = await api.invoices.get(invoiceId);
  const submissionRead = loadSubmission(invoice).then((submission) => ({ submission }));
  const [person, history, submission] = settledTuple(
    await Promise.allSettled([
      loadPerson(invoice.insured_person_id),
      loadInvoiceHistory(invoice.insured_person_id),
      submissionRead,
    ]),
  );
  return {
    invoice,
    insuredPerson: person?.insuredPerson ?? null,
    birthDate: person?.birthDate ?? null,
    history,
    submission: submission ? submission.submission : undefined,
    incomplete: !person || person.incomplete || !history || !submission,
  };
}

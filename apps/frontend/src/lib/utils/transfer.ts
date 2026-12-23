// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// What an invoice says about the bank transfer that pays it (docs/architecture.md §5.5),
// and whether the money has gone to that account before.

import { formatDate, normalizeIban, providerNameKey, type Invoice } from '@selbstbehalt/shared';

/** The three fields as they are stored on the invoice. */
export type TransferData = { [K in 'iban' | 'payee_name' | 'payment_reference']: string | null };

export interface Transfer {
  payee: string;
  iban: string;
  amount: number;
  reference: string;
}

/** Account holder: the practice itself unless the invoice names someone else. */
export const payeeOf = (invoice: Pick<Invoice, 'payee_name' | 'provider_name'>): string =>
  invoice.payee_name ?? invoice.provider_name;

/** Verwendungszweck when the invoice does not ask for a particular one. */
export function defaultReference(invoiceNumber: string | null | undefined, invoiceDate: string) {
  return invoiceNumber?.trim() || `Rechnung vom ${formatDate(invoiceDate)}`;
}

/** `null` while it is unknown where the money goes. */
export function transferOf(invoice: Invoice): Transfer | null {
  if (!invoice.iban) return null;
  return {
    payee: payeeOf(invoice),
    iban: invoice.iban,
    amount: invoice.total_amount,
    reference:
      invoice.payment_reference ?? defaultReference(invoice.invoice_number, invoice.invoice_date),
  };
}

/**
 * As it is stored: without what only repeats the invoice, so that it follows when the
 * invoice changes.
 */
export function compactTransfer(
  { iban, payee_name, payment_reference }: TransferData,
  invoice: { providerName: string; invoiceNumber: string | null },
): TransferData {
  const payee = payee_name?.trim() || null;
  const reference = payment_reference?.trim() || null;
  const isPractice = payee && providerNameKey(payee) === providerNameKey(invoice.providerName);
  return {
    iban: normalizeIban(iban ?? '') || null,
    payee_name: isPractice ? null : payee,
    payment_reference: reference === invoice.invoiceNumber?.trim() ? null : reference,
  };
}

const latestFirst = (a: Invoice, b: Invoice) => b.invoice_date.localeCompare(a.invoice_date);

/** An account known from an earlier invoice. */
export interface KnownAccount {
  iban: string;
  payee: string;
}

/** Every account the invoices name, each once with its latest holder. */
export function knownAccounts(invoices: readonly Invoice[]): KnownAccount[] {
  const accounts = new Map<string, KnownAccount>();
  for (const invoice of [...invoices].sort(latestFirst)) {
    if (invoice.iban && !accounts.has(invoice.iban)) {
      accounts.set(invoice.iban, { iban: invoice.iban, payee: payeeOf(invoice) });
    }
  }
  return [...accounts.values()];
}

export type AccountCheck =
  | { kind: 'used' }
  /** The same practice or payee was paid to another account so far. */
  | { kind: 'changed'; previous: string }
  | { kind: 'first' };

/**
 * Whether the account of an invoice is the one that was paid before. Only paid invoices
 * count: a second forged one must not vouch for the first.
 */
export function checkAccount(invoice: Invoice, invoices: readonly Invoice[]): AccountCheck {
  const paid = invoices.filter(
    (other) => other.id !== invoice.id && other.iban && other.status.payment === 'bezahlt',
  );
  if (paid.some(({ iban }) => iban === invoice.iban)) return { kind: 'used' };
  const payee = providerNameKey(payeeOf(invoice));
  const previous = paid
    .filter(
      (other) =>
        (other.provider_id !== null && other.provider_id === invoice.provider_id) ||
        providerNameKey(payeeOf(other)) === payee,
    )
    .sort(latestFirst)
    .at(0)?.iban;
  return previous ? { kind: 'changed', previous } : { kind: 'first' };
}

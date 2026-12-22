// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Fälligkeits-Kennzeichnung für Rechnungen (issue #288) — marries the user's
// settings (default payment term, reminder lead time, on/off) with the pure
// Zahlungsziel math in `@selbstbehalt/shared` (`utils/payment-due.ts`).
//
// The app deliberately has no push/OS notifications: there is no server to send
// them and a self-hosted PWA cannot schedule them reliably. "Benachrichtigung"
// here means silent UI marking — a badge on the invoice and its place on the start
// page — so the lead time only decides when something is *flagged*.
//
// Pure and deterministic: the reference day is injectable via `asOf`.

import {
  addDaysIso,
  daysUntilDue,
  paymentDueState,
  resolvePaymentDueDate,
  type DateInput,
  type Invoice,
  type PaymentDueState,
} from '@selbstbehalt/shared';

/** Settings-derived inputs for the classification. */
export interface PaymentDueOptions {
  /** Reminder lead time in days, or `null` when Fälligkeits-Hinweise are off. */
  leadDays: number | null;
  /** Standard-Zahlungsfrist, applied to invoices without a stored Zahlungsziel. */
  termDays: number;
  /** Reference day; defaults to today. */
  asOf?: DateInput;
}

/** An invoice together with its resolved Zahlungsziel and state. */
export interface DueInvoice {
  invoice: Invoice;
  /** The effective Zahlungsziel (stored, or derived from the invoice date). */
  dueDate: string;
  /** Calendar days until `dueDate`; negative once it has passed. */
  days: number;
  state: PaymentDueState;
}

/** Every state that exists purely to draw attention to a Zahlungsziel. */
const SUPPRESSED_WHEN_OFF: Partial<Record<PaymentDueState, PaymentDueState>> = {
  ueberfaellig: 'offen',
  faellig_bald: 'offen',
  terminiert_spaet: 'terminiert',
};

/**
 * Classifies one invoice against its Zahlungsziel. With `leadDays: null`
 * (Fälligkeits-Hinweise off) every attention-drawing state collapses to its
 * neutral counterpart, so no consumer can flag anything behind the user's back.
 */
export function classifyInvoiceDue(invoice: Invoice, options: PaymentDueOptions): DueInvoice {
  const { leadDays, termDays, asOf } = options;
  const dueDate = resolvePaymentDueDate(invoice, termDays);
  const state = paymentDueState({
    dueDate,
    payment: invoice.status.payment,
    paidOn: invoice.status.paid_on,
    asOf,
    leadDays: leadDays ?? 0,
  });
  return {
    invoice,
    dueDate,
    days: daysUntilDue(dueDate, asOf),
    state: leadDays === null ? (SUPPRESSED_WHEN_OFF[state] ?? state) : state,
  };
}

/**
 * The day an unpaid invoice starts to be flagged as due soon, or `null` when it is
 * paid, already flagged, or Fälligkeits-Hinweise are off. While the practice owes an
 * answer this is the day the app brings the invoice back to the user's attention.
 */
export function upcomingReminderDate(invoice: Invoice, options: PaymentDueOptions): string | null {
  const { leadDays, asOf } = options;
  if (leadDays === null || invoice.status.payment === 'bezahlt') return null;
  const { dueDate } = classifyInvoiceDue(invoice, options);
  const reminder = addDaysIso(dueDate, -leadDays);
  return daysUntilDue(reminder, asOf) > 0 ? reminder : null;
}

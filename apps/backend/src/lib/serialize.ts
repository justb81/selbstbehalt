// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Drizzle rows already have the snake_case wire shape of the shared Zod schemas
// (#10), so routes return and insert them as they are. Only the places where a
// DTO carries more than its row, or an insert needs a default, live here.

import type { InvoicePositionInput, InvoiceStatus } from '@selbstbehalt/shared';

import type { insuredPersons, invoices } from '../db/schema.js';

/** `person_name` is not stored on `insured_persons`; it comes from `persons` (#358). */
export function serializeInsuredPerson(
  row: typeof insuredPersons.$inferSelect,
  person_name: string,
) {
  return { ...row, person_name };
}

/**
 * The lifecycle `status` comes joined from the `invoice_current_status` view, and
 * `self_paid_amount` depends on the person's other invoices
 * (`lib/invoice-amounts.ts`): neither is a column of `invoices`.
 */
export function serializeInvoice(
  { invoice, status }: { invoice: typeof invoices.$inferSelect; status: InvoiceStatus },
  self_paid_amount: number,
) {
  return { ...invoice, self_paid_amount, status };
}

/** `quantity` is omittable on the wire and defaults to 1. */
export function toPositionInsert(invoice_id: string, input: InvoicePositionInput) {
  return { ...input, invoice_id, quantity: input.quantity ?? 1 };
}

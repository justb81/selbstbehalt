// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

import { auditFields, iban, isoDate, money, uuid } from '../common.js';
import { payeeNameSchema } from './billing-service.js';
import {
  clarificationStatusSchema,
  paymentStatusSchema,
  providerTypeSchema,
  reviewStatusSchema,
  submissionStatusSchema,
} from '../enums.js';
import { invoicePositionInputSchema, invoicePositionSchema } from './invoice-position.js';

/**
 * Derived lifecycle state of an invoice — the latest value of each of the four
 * tracks (read from the `invoice_current_status` view, read-only on the client).
 * `paid_on` is the ISO date of the most recent `bezahlt` payment event, or null
 * while payment is `offen`; `asked_on` is the day the practice was asked, or null
 * unless an answer is outstanding (`in_klärung`).
 */
export const invoiceStatusSchema = z
  .object({
    review: reviewStatusSchema,
    clarification: clarificationStatusSchema,
    payment: paymentStatusSchema,
    submission: submissionStatusSchema,
    asked_on: isoDate.nullable(),
    paid_on: isoDate.nullable(),
  })
  .strict();
export type InvoiceStatus = z.infer<typeof invoiceStatusSchema>;

/**
 * Client-settable fields on invoice create/update.
 * `eligible_amount` (Σ positions.eligible_amount) and `self_paid_amount` (Σ charged_amount
 * minus what the insurer paid out after the Selbstbehalt) are derived server-side and must
 * not be sent by the client.
 */
export const invoiceCreateSchema = z
  .object({
    insured_person_id: uuid,
    invoice_date: isoDate,
    /**
     * Zahlungsziel — the day the invoice must be paid by (§5.5). Detected from the
     * invoice text or prefilled as `invoice_date + Standardzahlungsfrist`; `null`
     * means "derive from `invoice_date`" (see `resolvePaymentDueDate`). Distinct
     * from `status.paid_on`, which records when payment actually happened (or, for
     * a Terminüberweisung, is scheduled to happen).
     */
    payment_due_date: isoDate.nullish(),
    invoice_number: z.string().nullish(),
    /**
     * Name of the practice. On write it finds the practice (by name or a learned
     * spelling) or creates it; on read it is always the name of the linked one.
     */
    provider_name: z.string().trim().min(1, 'Name der Praxis darf nicht leer sein'),
    provider_type: providerTypeSchema.nullish(),
    total_amount: money,
    /**
     * Where the invoice asks the money to go: a copy per invoice, because an account can
     * change. The lengths are those a GiroCode has room for.
     */
    iban: iban.nullish(),
    /** Account holder; `null` when it is the practice itself. */
    payee_name: payeeNameSchema.nullish(),
    /** Verwendungszweck; `null` when it is the invoice number. */
    payment_reference: z
      .string()
      .trim()
      .min(1)
      .max(140, 'Verwendungszweck ist zu lang (140 Zeichen)')
      .nullish(),
    // Lifecycle state is derived from the status-event log, never set on create:
    // a new invoice always starts in every track's ground state.
    file_path: z.string().nullish(),
    ocr_raw: z.string().nullish(),
    notes: z.string().nullish(),
  })
  .strict();

/**
 * `POST /api/invoices` body: an invoice plus its line items, persisted together
 * in one transaction (§5.4). Positions omit `invoice_id` — it is assigned from
 * the invoice the same request creates.
 */
export const invoiceCreatePayloadSchema = invoiceCreateSchema.extend({
  positions: z.array(invoicePositionInputSchema).optional(),
  /** How the scan read the practice, if it is worth recognising next time. */
  provider_alias: z.string().optional(),
});

/**
 * Read-back shape of a persisted invoice. `eligible_amount` and `self_paid_amount`
 * are server-computed (read-only from the client's perspective).
 */
export const invoiceSchema = invoiceCreateSchema.extend({
  ...auditFields,
  // Server-derived from `provider_name`; `null` only on rows written past the API.
  provider_id: uuid.nullable(),
  // Server-derived from `payee_name`; `null` when the practice collects its money itself.
  billing_service_id: uuid.nullable(),
  // Server-computed: Σ positions.eligible_amount (nullable until the engine has run).
  eligible_amount: money.nullish(),
  // Server-derived on read: Σ charged_amount − payout. The payout is what the insurer
  // recognised beyond the Selbstbehalt, across all invoices of the person and Leistungsjahr.
  self_paid_amount: money,
  // Server-derived from the status-event log (latest event per track); read-only.
  status: invoiceStatusSchema,
});

/** Detail shape returned by `GET /api/invoices/:id` — the invoice with its lines. */
export const invoiceWithPositionsSchema = invoiceSchema.extend({
  positions: z.array(invoicePositionSchema),
});

export const invoiceUpdateSchema = invoiceCreateSchema.partial();

/** `PUT /api/invoices/:id` body: partial invoice fields plus optional positions replacement. */
export const invoiceUpdatePayloadSchema = invoiceUpdateSchema.extend({
  positions: z.array(invoicePositionInputSchema).optional(),
  provider_alias: z.string().optional(),
  /**
   * An unknown `provider_name` is the right spelling of the linked practice, which is
   * renamed on all its invoices. Without it the name creates another practice.
   */
  rename_provider: z.boolean().optional(),
});

/**
 * `POST /api/invoices/:id/review` body: toggles the review track (`neu ↔ geprüft`).
 * `geprüft → neu` is only allowed while both other tracks are still in their ground state.
 */
export const invoiceReviewChangeSchema = z
  .object({
    status: reviewStatusSchema,
    note: z.string().nullish(),
  })
  .strict();

/**
 * `POST /api/invoices/:id/clarification` body: moves the clarification track. Asking
 * the practice (`in_klärung`) is possible at any time, an answer (`geklärt` or
 * `strittig`) only while one is outstanding; `keine_rückfrage` takes the question back.
 */
export const invoiceClarificationChangeSchema = z
  .object({
    status: clarificationStatusSchema,
    note: z.string().nullish(),
  })
  .strict();

/**
 * `POST /api/invoices/:id/payment` body: toggles the payment track (`offen ↔ bezahlt`),
 * independent of submission. `offen → bezahlt` requires `review = 'geprüft'`. `paid_on`
 * becomes the event's `changed_at` (Zahlungsdatum), defaulting to today when omitted.
 */
export const invoicePaymentChangeSchema = z
  .object({
    status: paymentStatusSchema,
    paid_on: isoDate.nullish(),
    note: z.string().nullish(),
  })
  .strict();

/**
 * `PUT /api/invoices/:id/refund` body: per-position refund amounts — what the insurer
 * recognised, before the Selbstbehalt, even if it paid out less or nothing.
 * From `submission = 'eingereicht'`, advances the submission track → `erstattet` and
 * writes refund_amount per position. From `erstattet`, corrects the already-recorded
 * amounts in place without a track change (issue #230 "Bearbeiten"). refund_amount = 0
 * represents a rejection (Ablehnung) for that position.
 */
export const invoiceRefundPayloadSchema = z
  .object({
    positions: z.array(z.object({ id: uuid, refund_amount: money.nullable() }).strict()),
    note: z.string().nullish(),
    refund_date: isoDate.nullish(),
  })
  .strict();

/**
 * `POST /api/invoices/:id/submission/revert` body (issue #230 "Löschen"): steps the
 * submission track back one level (`erstattet → eingereicht`, `eingereicht →
 * nicht_eingereicht`) by appending a ground-state event, and discards the data that
 * step captured — the per-position `refund_amount`/`refund_date` for `erstattet`, or
 * the `submissions` row for `eingereicht`. (Reverting a payment is just
 * `POST /api/invoices/:id/payment {status:'offen'}`.)
 */
export const invoiceRevertSchema = z
  .object({
    note: z.string().nullish(),
  })
  .strict();

export type InvoiceCreate = z.infer<typeof invoiceCreateSchema>;
export type InvoiceCreatePayload = z.infer<typeof invoiceCreatePayloadSchema>;
export type Invoice = z.infer<typeof invoiceSchema>;
export type InvoiceWithPositions = z.infer<typeof invoiceWithPositionsSchema>;
export type InvoiceUpdate = z.infer<typeof invoiceUpdateSchema>;
export type InvoiceUpdatePayload = z.infer<typeof invoiceUpdatePayloadSchema>;
export type InvoiceReviewChange = z.infer<typeof invoiceReviewChangeSchema>;
export type InvoiceClarificationChange = z.infer<typeof invoiceClarificationChangeSchema>;
export type InvoicePaymentChange = z.infer<typeof invoicePaymentChangeSchema>;
export type InvoiceRefundPayload = z.infer<typeof invoiceRefundPayloadSchema>;
export type InvoiceRevert = z.infer<typeof invoiceRevertSchema>;

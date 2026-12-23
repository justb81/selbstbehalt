// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/invoices` CRUD plus the lifecycle endpoints (§5.4, issue #12/#139/#142).
//
// The lifecycle is modelled as four INDEPENDENT tracks whose current value is
// derived from the append-only `invoice_status_events` log (latest event per track,
// read from the `invoice_current_status` view):
//   review:         neu ↔ geprüft            (Anlage/Prüfung gate)
//   clarification:  keine_rückfrage → in_klärung → geklärt | strittig  (Rückfrage bei der Praxis)
//   payment:        offen ↔ bezahlt          (Bezahlung an den Arzt)
//   submission:     nicht_eingereicht → eingereicht → erstattet
//
// Payment and submission run in parallel — the insurer's refund often arrives before
// the doctor is paid — and both may only leave their ground state once review = geprüft.
// The clarification track is informative: it depends on no other track and locks none.
// Once an invoice is paid or submitted, only its practice, its notes and the transfer data
// can still be edited (`isAllowedOnLockedInvoice`). `eligible_amount` is recomputed from the
// positions on every write; `self_paid_amount` is derived on read, because the
// Selbstbehalt spans all invoices of a Leistungsjahr (lib/invoice-amounts.ts).
//
// Stepping back (issue #230): reverting a payment is POST /:id/payment {status:'offen'};
// POST /:id/submission/revert steps the submission track back one level, discarding the
// data that step captured. PUT /:id/submission and PUT /:id/refund correct that data in
// place without a track change.

import {
  clarificationStatusValues,
  invoiceClarificationChangeSchema,
  invoiceCreatePayloadSchema,
  invoicePaymentChangeSchema,
  invoiceRefundPayloadSchema,
  invoiceReviewChangeSchema,
  invoiceRevertSchema,
  invoiceUpdatePayloadSchema,
  isAllowedOnLockedInvoice,
  isInvoiceLocked,
  isoDate,
  paymentStatusValues,
  reviewStatusValues,
  submissionInputSchema,
  submissionStatusValues,
  submissionUpdateSchema,
  todayIso,
  uuid,
  type Invoice,
  type InvoiceStatusEvent,
  type InvoiceWithPositions,
  type InvoicePosition,
} from '@selbstbehalt/shared';
import { and, desc, eq, gte, inArray, lte, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import type { Database, Executor } from '../db/client.js';
import {
  billingServices,
  insuredPersons,
  invoiceCurrentStatus,
  invoicePositions,
  invoiceStatusEvents,
  invoices,
  providers,
  submissions,
} from '../db/schema.js';
import { assignBillingService, removeBillingServiceIfUnused } from '../lib/billing-services.js';
import { assertFkExists, findById, requireRow, updateOrReturn } from '../lib/db-helpers.js';
import { loadInvoiceAmounts } from '../lib/invoice-amounts.js';
import { assignProvider, rememberType, removeIfUnused } from '../lib/providers.js';
import { serializeInvoice, toPositionInsert } from '../lib/serialize.js';
import { idParam, jsonBody, queryParams } from '../lib/validation.js';

const listQuerySchema = z.object({
  insured_person_id: uuid.optional(),
  review: z.enum(reviewStatusValues).optional(),
  clarification: z.enum(clarificationStatusValues).optional(),
  payment: z.enum(paymentStatusValues).optional(),
  submission: z.enum(submissionStatusValues).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().min(1).optional(),
  // `positions` makes the list return `InvoiceWithPositions[]`. The Günstiger-
  // prüfung and `aggregatePriorClaims` need the line items of *every* invoice of
  // a person; without this the frontend fetched them one by one (N+1, #463).
  include: z.enum(['positions']).optional(),
});

/** Invoices joined with their derived lifecycle state from `invoice_current_status`. */
function selectInvoicesWithStatus(db: Executor) {
  return db
    .select({
      invoice: invoices,
      status: {
        review: invoiceCurrentStatus.review,
        clarification: invoiceCurrentStatus.clarification,
        payment: invoiceCurrentStatus.payment,
        submission: invoiceCurrentStatus.submission,
        asked_on: invoiceCurrentStatus.asked_on,
        paid_on: invoiceCurrentStatus.paid_on,
      },
    })
    .from(invoices)
    .innerJoin(invoiceCurrentStatus, eq(invoiceCurrentStatus.invoice_id, invoices.id));
}

function findInvoice(db: Executor, id: string) {
  return selectInvoicesWithStatus(db).where(eq(invoices.id, id)).get();
}

/** The most recent submission of an invoice, or undefined if it was never submitted. */
function findLatestSubmission(db: Executor, invoiceId: string) {
  return db
    .select()
    .from(submissions)
    .where(eq(submissions.invoice_id, invoiceId))
    .orderBy(desc(submissions.submitted_at))
    .limit(1)
    .get();
}

/** Append an immutable status event for a track transition. */
function appendEvent(
  db: Executor,
  invoiceId: string,
  track: InvoiceStatusEvent['track'],
  status: InvoiceStatusEvent['status'],
  note?: string | null,
  changedAt?: string,
): void {
  db.insert(invoiceStatusEvents)
    .values({
      invoice_id: invoiceId,
      track,
      status,
      note: note ?? null,
      ...(changedAt ? { changed_at: changedAt } : {}),
    })
    .run();
}

/**
 * Case-sensitive substring match that treats the search term literally: the LIKE
 * wildcards `%` and `_` (and the escape `\`) are escaped so a query like `%` or
 * `_` matches those characters instead of "anything". `ESCAPE '\'` activates the
 * escaping in SQLite.
 */
function likeContains(column: AnyColumn, term: string): SQL {
  const escaped = term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return sql`${column} LIKE ${`%${escaped}%`} ESCAPE '\\'`;
}

/** The invoice DTO with its derived lifecycle state and self-borne amount. */
function invoiceDto(db: Database, row: NonNullable<ReturnType<typeof findInvoice>>): Invoice {
  const amounts = loadInvoiceAmounts(db, row.invoice.insured_person_id).get(row.invoice.id);
  return serializeInvoice(row, amounts?.selfPaid ?? 0);
}

/** Assemble the detail response: the invoice joined with its line items. */
function invoiceWithPositions(db: Database, id: string): InvoiceWithPositions {
  const invoice = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
  const positions = db
    .select()
    .from(invoicePositions)
    .where(eq(invoicePositions.invoice_id, id))
    .all();
  return {
    ...invoiceDto(db, invoice),
    positions,
  };
}

/**
 * Recompute and persist `eligible_amount` = Σ positions.eligible_amount after a
 * position change. Must be called inside the same transaction that modified positions.
 */
function recalcEligibleAmount(db: Executor, invoiceId: string): void {
  db.run(sql`
    UPDATE ${invoices}
    SET eligible_amount = (
      SELECT SUM(eligible_amount) FROM ${invoicePositions}
      WHERE invoice_id = ${invoiceId}
    )
    WHERE id = ${invoiceId}
  `);
}

export function createInvoicesRoute(db: Database) {
  return new Hono()
    .get('/', queryParams(listQuerySchema), (c) => {
      const f = c.req.valid('query');
      const conditions: (SQL | undefined)[] = [
        f.insured_person_id ? eq(invoices.insured_person_id, f.insured_person_id) : undefined,
        f.review ? eq(invoiceCurrentStatus.review, f.review) : undefined,
        f.clarification ? eq(invoiceCurrentStatus.clarification, f.clarification) : undefined,
        f.payment ? eq(invoiceCurrentStatus.payment, f.payment) : undefined,
        f.submission ? eq(invoiceCurrentStatus.submission, f.submission) : undefined,
        f.from ? gte(invoices.invoice_date, f.from) : undefined,
        f.to ? lte(invoices.invoice_date, f.to) : undefined,
        f.q
          ? or(
              likeContains(invoices.provider_name, f.q),
              likeContains(invoices.invoice_number, f.q),
            )
          : undefined,
      ];
      const rows = selectInvoicesWithStatus(db)
        .where(and(...conditions))
        .all();
      const amounts = loadInvoiceAmounts(db, f.insured_person_id);
      const list = rows.map((r) => serializeInvoice(r, amounts.get(r.invoice.id)?.selfPaid ?? 0));
      if (f.include !== 'positions') return c.json(list);

      // All line items of the listed invoices in ONE query, grouped by invoice —
      // the point of the flag is that it stays a single round trip (#463).
      const byInvoice = new Map<string, InvoicePosition[]>(list.map((invoice) => [invoice.id, []]));
      if (list.length > 0) {
        const positionRows = db
          .select()
          .from(invoicePositions)
          .where(
            inArray(
              invoicePositions.invoice_id,
              list.map((invoice) => invoice.id),
            ),
          )
          .all();
        for (const row of positionRows) {
          byInvoice.get(row.invoice_id)?.push(row);
        }
      }
      const withPositions: InvoiceWithPositions[] = list.map((invoice) => ({
        ...invoice,
        positions: byInvoice.get(invoice.id) ?? [],
      }));
      return c.json(withPositions);
    })
    .post('/', jsonBody(invoiceCreatePayloadSchema), (c) => {
      const input = c.req.valid('json');
      assertFkExists(
        db,
        insuredPersons,
        input.insured_person_id,
        `Versicherte Person ${input.insured_person_id} existiert nicht`,
      );
      const { positions, provider_alias, ...invoiceInput } = input;

      // Invoice, its practice, its positions and the initial status event are written in one
      // transaction so a partial insert can never leave an invoice without its
      // lines or without its audit trail. After inserting, recalculate the
      // derived eligible_amount.
      const { invoice, insertedPositions } = db.transaction((tx) => {
        const provider = assignProvider(tx, invoiceInput.provider_name, {
          provider_type: invoiceInput.provider_type,
          provider_alias,
        });
        rememberType(tx, provider.id, invoiceInput.provider_type);
        const { iban, payee_name } = invoiceInput;
        const service = assignBillingService(tx, {
          iban,
          payee_name,
          provider_name: provider.name,
        });
        const invoice = tx
          .insert(invoices)
          .values({
            ...invoiceInput,
            provider_id: provider.id,
            provider_name: provider.name,
            payee_name: service?.name ?? payee_name,
            billing_service_id: service?.id,
          })
          .returning()
          .get();
        const insertedPositions =
          positions && positions.length > 0
            ? tx
                .insert(invoicePositions)
                .values(positions.map((p) => toPositionInsert(invoice.id, p)))
                .returning()
                .all()
            : [];
        if (insertedPositions.length > 0) {
          recalcEligibleAmount(tx, invoice.id);
        }
        // Record the initial review event so the Statusverlauf reflects creation
        // (the ground state derives correctly with or without it).
        appendEvent(tx, invoice.id, 'review', 'neu');
        return { invoice: findInvoice(tx, invoice.id)!, insertedPositions };
      });

      const body: InvoiceWithPositions = {
        ...invoiceDto(db, invoice),
        positions: insertedPositions,
      };
      return c.json(body, 201);
    })
    .get('/:id/events', idParam, (c) => {
      const { id } = c.req.valid('param');
      requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      const rows = db
        .select()
        .from(invoiceStatusEvents)
        .where(eq(invoiceStatusEvents.invoice_id, id))
        // Newest first in recording order; changed_at may carry a back- or future-dated
        // Zahlungsdatum (ADR-0008).
        .orderBy(sql`${invoiceStatusEvents}.rowid DESC`)
        .all();
      return c.json(rows);
    })
    .get('/:id', idParam, (c) => c.json(invoiceWithPositions(db, c.req.valid('param').id)))
    .put('/:id', idParam, jsonBody(invoiceUpdatePayloadSchema), (c) => {
      const { id } = c.req.valid('param');
      const { invoice, status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');

      const input = c.req.valid('json');
      if (isInvoiceLocked(status) && !isAllowedOnLockedInvoice(input)) {
        throw new HTTPException(422, {
          message:
            'An bezahlten oder eingereichten Rechnungen lassen sich nur Praxis, Notizen und Überweisungsdaten ändern',
        });
      }

      if (input.insured_person_id !== undefined)
        assertFkExists(
          db,
          insuredPersons,
          input.insured_person_id,
          `Versicherte Person ${input.insured_person_id} existiert nicht`,
        );

      const { positions, provider_alias, rename_provider, ...fields } = input;

      db.transaction((tx) => {
        const current = invoice.provider_id
          ? findById(tx, providers, invoice.provider_id)
          : undefined;
        const provider =
          fields.provider_name === undefined
            ? current
            : assignProvider(
                tx,
                fields.provider_name,
                {
                  provider_type: fields.provider_type ?? invoice.provider_type,
                  provider_alias,
                  rename_provider,
                },
                current,
              );
        const { iban, payee_name, provider_name } = {
          ...invoice,
          ...fields,
          ...(provider && { provider_name: provider.name }),
        };
        const currentService = invoice.billing_service_id
          ? findById(tx, billingServices, invoice.billing_service_id)
          : undefined;
        const service = assignBillingService(
          tx,
          { iban, payee_name, provider_name },
          currentService,
        );
        const changes = {
          ...fields,
          ...(provider && { provider_id: provider.id, provider_name }),
          payee_name: service?.name ?? payee_name,
          billing_service_id: service?.id ?? null,
        };
        tx.update(invoices).set(changes).where(eq(invoices.id, id)).run();
        if (provider) rememberType(tx, provider.id, fields.provider_type);
        if (current && current.id !== provider?.id) removeIfUnused(tx, current.id, provider);
        if (currentService && currentService.id !== service?.id) {
          removeBillingServiceIfUnused(tx, currentService.id);
        }

        if (positions === undefined) return;
        tx.delete(invoicePositions).where(eq(invoicePositions.invoice_id, id)).run();
        if (positions.length > 0) {
          tx.insert(invoicePositions)
            .values(positions.map((p) => toPositionInsert(id, p)))
            .run();
        }
        recalcEligibleAmount(tx, id);
      });
      return c.json(invoiceWithPositions(db, id));
    })
    .delete('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      db.transaction((tx) => {
        // Cascades to positions, status events, and the submission (FK ON DELETE CASCADE).
        const deleted = requireRow(
          () => tx.delete(invoices).where(eq(invoices.id, id)).returning().get(),
          'Rechnung nicht gefunden',
        );
        if (deleted.provider_id) removeIfUnused(tx, deleted.provider_id);
        if (deleted.billing_service_id) {
          removeBillingServiceIfUnused(tx, deleted.billing_service_id);
        }
      });
      return c.body(null, 204);
    })
    .post('/:id/review', idParam, jsonBody(invoiceReviewChangeSchema), (c) => {
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      const input = c.req.valid('json');
      if (status.review === input.status) {
        throw new HTTPException(409, {
          message: `Prüfstatus ist bereits '${input.status}'`,
        });
      }
      if (input.status === 'neu' && isInvoiceLocked(status)) {
        throw new HTTPException(409, {
          message:
            'Die Prüfung kann nicht zurückgenommen werden, solange Zahlung oder Einreichung erfasst ist',
        });
      }
      appendEvent(db, id, 'review', input.status, input.note);
      return c.json(invoiceDto(db, findInvoice(db, id)!));
    })
    .post('/:id/clarification', idParam, jsonBody(invoiceClarificationChangeSchema), (c) => {
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      const input = c.req.valid('json');
      if (status.clarification === input.status) {
        throw new HTTPException(409, { message: `Klärungsstatus ist bereits '${input.status}'` });
      }
      const isAnswer = input.status === 'geklärt' || input.status === 'strittig';
      if (isAnswer && status.clarification !== 'in_klärung') {
        throw new HTTPException(409, {
          message: "Eine Antwort setzt eine offene Rückfrage voraus (Status 'in_klärung')",
        });
      }
      appendEvent(db, id, 'clarification', input.status, input.note);
      return c.json(invoiceDto(db, findInvoice(db, id)!));
    })
    .post('/:id/payment', idParam, jsonBody(invoicePaymentChangeSchema), (c) => {
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      const input = c.req.valid('json');
      if (status.payment === input.status) {
        throw new HTTPException(409, { message: `Zahlungsstatus ist bereits '${input.status}'` });
      }
      if (input.status === 'bezahlt' && status.review !== 'geprüft') {
        throw new HTTPException(409, {
          message: "Die Rechnung muss vor der Zahlung geprüft sein (Status 'geprüft')",
        });
      }
      // The payment event's changed_at carries the Zahlungsdatum (paid_on): store it
      // at day granularity so the derived paid_on round-trips exactly (else: now).
      const changedAt =
        input.status === 'bezahlt' ? `${input.paid_on ?? todayIso()}T00:00:00.000Z` : undefined;
      appendEvent(db, id, 'payment', input.status, input.note, changedAt);
      return c.json(invoiceDto(db, findInvoice(db, id)!));
    })
    .post('/:id/submit', idParam, jsonBody(submissionInputSchema), (c) => {
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      if (status.review !== 'geprüft') {
        throw new HTTPException(409, {
          message: "Die Rechnung muss vor der Einreichung geprüft sein (Status 'geprüft')",
        });
      }
      if (status.submission !== 'nicht_eingereicht') {
        throw new HTTPException(409, {
          message: `Rechnung ist bereits '${status.submission}' und kann nicht erneut eingereicht werden`,
        });
      }

      const input = c.req.valid('json');
      const submission = db.transaction((tx) => {
        const row = tx
          .insert(submissions)
          .values({
            ...input,
            invoice_id: id,
            submitted_at: input.submitted_at ?? new Date().toISOString(),
          })
          .returning()
          .get();
        appendEvent(tx, id, 'submission', 'eingereicht');
        return row;
      });

      return c.json(submission, 201);
    })
    .get('/:id/submission', idParam, (c) => {
      const { id } = c.req.valid('param');
      requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      const submission = requireRow(
        () => findLatestSubmission(db, id),
        'Für diese Rechnung liegt keine Einreichung vor',
      );
      return c.json(submission);
    })
    .put('/:id/submission', idParam, jsonBody(submissionUpdateSchema), (c) => {
      // Corrects the submission captured by /submit in place (issue #230
      // "Bearbeiten") — the submission track stays 'eingereicht', no new event.
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      if (status.submission !== 'eingereicht') {
        throw new HTTPException(409, {
          message: `Einreichung kann nur im Status 'eingereicht' bearbeitet werden (Status: '${status.submission}')`,
        });
      }
      const submission = requireRow(
        () => findLatestSubmission(db, id),
        'Für diese Rechnung liegt keine Einreichung vor',
      );

      const changes = c.req.valid('json');
      const updated = updateOrReturn(
        changes,
        () =>
          db
            .update(submissions)
            .set(changes)
            .where(eq(submissions.id, submission.id))
            .returning()
            .get()!,
        submission,
      );
      return c.json(updated);
    })
    .put('/:id/refund', idParam, jsonBody(invoiceRefundPayloadSchema), (c) => {
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      // From 'eingereicht' this captures the refund for the first time and advances
      // the submission track to 'erstattet'; from 'erstattet' it corrects the
      // already-recorded amounts in place (issue #230 "Bearbeiten").
      const isFirstCapture = status.submission === 'eingereicht';
      if (!isFirstCapture && status.submission !== 'erstattet') {
        throw new HTTPException(409, {
          message: `Erstattung nur für eingereichte oder bereits erstattete Rechnungen möglich (Status: '${status.submission}')`,
        });
      }

      const input = c.req.valid('json');

      db.transaction((tx) => {
        // Update refund_amount per position.
        for (const p of input.positions) {
          tx.update(invoicePositions)
            .set({ refund_amount: p.refund_amount })
            .where(and(eq(invoicePositions.id, p.id), eq(invoicePositions.invoice_id, id)))
            .run();
        }
        // Update submission refund_date if provided.
        if (input.refund_date) {
          const latest = findLatestSubmission(tx, id);
          if (latest) {
            tx.update(submissions)
              .set({ refund_date: input.refund_date })
              .where(eq(submissions.id, latest.id))
              .run();
          }
        }
        if (isFirstCapture) {
          appendEvent(tx, id, 'submission', 'erstattet', input.note);
        }
      });

      return c.json(invoiceWithPositions(db, id));
    })
    .post('/:id/submission/revert', idParam, jsonBody(invoiceRevertSchema), (c) => {
      // Steps the submission track back one level (issue #230 "Löschen"),
      // discarding the data that step captured.
      const { id } = c.req.valid('param');
      const { status } = requireRow(() => findInvoice(db, id), 'Rechnung nicht gefunden');
      if (status.submission === 'nicht_eingereicht') {
        throw new HTTPException(409, {
          message: 'Für diese Rechnung liegt keine Einreichung vor, die zurückgenommen werden kann',
        });
      }
      const input = c.req.valid('json');

      db.transaction((tx) => {
        if (status.submission === 'erstattet') {
          // Discard the refund captured by eingereicht → erstattet.
          tx.update(invoicePositions)
            .set({ refund_amount: null })
            .where(eq(invoicePositions.invoice_id, id))
            .run();
          tx.update(submissions)
            .set({ refund_date: null })
            .where(eq(submissions.invoice_id, id))
            .run();
          appendEvent(tx, id, 'submission', 'eingereicht', input.note);
        } else {
          // eingereicht → nicht_eingereicht: discard the submission row entirely.
          tx.delete(submissions).where(eq(submissions.invoice_id, id)).run();
          appendEvent(tx, id, 'submission', 'nicht_eingereicht', input.note);
        }
      });

      return c.json(invoiceWithPositions(db, id));
    });
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Drizzle ORM schema — the persistent data model from docs/architecture.md §5.5.
//
// Conventions (per §5.5 and CLAUDE.md):
//   - UUID TEXT primary keys, generated app-side via `crypto.randomUUID()`.
//   - Money is REAL (EUR).
//   - `bre_structure` / `included_benefits` are JSON stored as TEXT.
//   - Timestamps are ISO-8601 strings (TEXT) so they round-trip 1:1 with the
//     `@selbstbehalt/shared` Zod schemas (which expect ISO-8601 with offset).
//   - String enum columns are typed against the shared enum unions.

import { randomUUID } from 'node:crypto';

import type {
  BenefitCategory,
  BREStructure,
  ClarificationStatus,
  ContractType,
  GoaeCategory,
  IncludedBenefits,
  InvoiceStatusEventValue,
  PaymentStatus,
  ProviderType,
  ReviewStatus,
  StatusTrack,
  SubmissionChannel,
  SubmissionStatus,
} from '@selbstbehalt/shared';
import {
  index,
  integer,
  real,
  sqliteTable,
  sqliteView,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** A UUID TEXT primary key with an app-side default. */
const uuidPk = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => randomUUID());

/** An ISO-8601 creation timestamp defaulted at insert time. */
const createdAt = () =>
  text('created_at')
    .notNull()
    .$defaultFn(() => new Date().toISOString());

export const persons = sqliteTable('persons', {
  id: uuidPk(),
  name: text('name').notNull(),
  birthDate: text('birth_date'),
  createdAt: createdAt(),
});

// The Hauptvertrag: insurer, contract number and the Versicherungsnehmer
// (policyholder). Tariff-specific cover lives per insured person below.
export const contracts = sqliteTable('contracts', {
  id: uuidPk(),
  policyholderId: text('policyholder_id')
    .notNull()
    .references(() => persons.id, { onDelete: 'cascade' }),
  insurerName: text('insurer_name').notNull(),
  contractNumber: text('contract_number'),
  type: text('type').$type<ContractType>().notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date'),
  notes: text('notes'),
  createdAt: createdAt(),
});

// A versicherte Person on a contract — the join of persons × contracts that
// carries the individual cover (own KVNR, tariff, premium, Selbstbehalt, BRE).
// A given person may appear only once per contract: the (contract, person) pair
// is unique, so invoices and BRE periods always reference an unambiguous row.
export const insuredPersons = sqliteTable(
  'insured_persons',
  {
    id: uuidPk(),
    contractId: text('contract_id')
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => persons.id, { onDelete: 'cascade' }),
    kvnr: text('kvnr'),
    tariffName: text('tariff_name'),
    monthlyPremium: real('monthly_premium').notNull(),
    selfRetention: real('self_retention').notNull().default(0),
    breStructure: text('bre_structure', { mode: 'json' }).$type<BREStructure>(),
    includedBenefits: text('included_benefits', { mode: 'json' }).$type<IncludedBenefits>(),
    startDate: text('start_date'),
    endDate: text('end_date'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('insured_persons_contract_person_unique').on(table.contractId, table.personId),
  ],
);

export const invoices = sqliteTable('invoices', {
  id: uuidPk(),
  insuredPersonId: text('insured_person_id')
    .notNull()
    .references(() => insuredPersons.id, { onDelete: 'cascade' }),
  invoiceDate: text('invoice_date').notNull(),
  /**
   * Zahlungsziel (ISO YYYY-MM-DD, issue #288). Nullable: rows created before the
   * column existed derive it as `invoice_date` + the configured default term.
   * Not to be confused with the Zahlungsdatum, which is the `bezahlt` event's
   * `changed_at` (see `invoiceCurrentStatus.paidOn`).
   */
  paymentDueDate: text('payment_due_date'),
  invoiceNumber: text('invoice_number'),
  providerName: text('provider_name').notNull(),
  providerType: text('provider_type').$type<ProviderType>(),
  totalAmount: real('total_amount').notNull(),
  // Server-computed: Σ positions.eligible_amount (read-only from the client).
  eligibleAmount: real('eligible_amount'),
  // No denormalised status column: the lifecycle state is derived from
  // invoice_status_events (see invoiceCurrentStatus view / deriveInvoiceStatus).
  filePath: text('file_path'),
  ocrRaw: text('ocr_raw'),
  notes: text('notes'),
  createdAt: createdAt(),
});

export const invoicePositions = sqliteTable('invoice_positions', {
  id: uuidPk(),
  invoiceId: text('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'cascade' }),
  goaeNumber: text('goae_number').notNull(),
  goaeCategory: text('goae_category').$type<GoaeCategory>(),
  /**
   * Tarif-Leistungsbereich für die Erstattung (nullable = Alt-Position vor der
   * Kategorie-Erstattung). Beim Speichern aus der Gebühren-Tabelle / Auslagen-
   * Herleitung aufgelöst; gruppiert die Erstattungs-Erfassung je Kategorie.
   */
  benefitCategory: text('benefit_category').$type<BenefitCategory>(),
  /** Anzahl (quantity); defaults to 1. */
  quantity: integer('quantity').notNull().default(1),
  /** Leistungsdatum (ISO YYYY-MM-DD); Pflichtfeld ab Migration 0004. */
  treatmentDate: text('treatment_date').notNull(),
  description: text('description'),
  multiplier: real('multiplier').notNull(),
  baseAmount: real('base_amount').notNull(),
  chargedAmount: real('charged_amount').notNull(),
  /** Erstattungsfähiger Betrag je Position in EUR (nullable = noch nicht berechnet). */
  eligibleAmount: real('eligible_amount'),
  /**
   * Vom Versicherer anerkannter Betrag je Position, **vor** Abzug des Selbstbehalts
   * (nullable = noch nicht abgerechnet; 0 = Ablehnung). Was davon ausgezahlt wurde,
   * leitet `lib/invoice-amounts.ts` ab.
   */
  refundAmount: real('refund_amount'),
  isValid: integer('is_valid', { mode: 'boolean' }),
  flagReason: text('flag_reason'),
});

/**
 * Immutable audit trail and **single source of truth** for the invoice lifecycle.
 * Every track transition (review, clarification, payment, submit, refund, or a revert
 * back to a ground state) appends a row here; the current per-track state is derived as the
 * latest event per track (see `invoiceCurrentStatus` / `deriveInvoiceStatus`).
 */
export const invoiceStatusEvents = sqliteTable(
  'invoice_status_events',
  {
    id: uuidPk(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    track: text('track').$type<StatusTrack>().notNull(),
    status: text('status').$type<InvoiceStatusEventValue>().notNull(),
    changedAt: text('changed_at')
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    note: text('note'),
  },
  (table) => [
    index('invoice_status_events_invoice_track_idx').on(
      table.invoiceId,
      table.track,
      table.changedAt,
    ),
  ],
);

/**
 * Derived current lifecycle state per invoice — the latest event value of each of the
 * four tracks, falling back to the track's ground state when it has no event yet.
 * Created via migration 0010; `.existing()` tells Drizzle not to manage its DDL. Lets
 * list/stats queries filter on the current state as if it were a column.
 */
export const invoiceCurrentStatus = sqliteView('invoice_current_status', {
  invoiceId: text('invoice_id').notNull(),
  review: text('review').$type<ReviewStatus>().notNull(),
  clarification: text('clarification').$type<ClarificationStatus>().notNull(),
  payment: text('payment').$type<PaymentStatus>().notNull(),
  submission: text('submission').$type<SubmissionStatus>().notNull(),
  askedOn: text('asked_on'),
  paidOn: text('paid_on'),
}).existing();

export const submissions = sqliteTable('submissions', {
  id: uuidPk(),
  invoiceId: text('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'cascade' }),
  submittedAt: text('submitted_at'),
  submittedVia: text('submitted_via').$type<SubmissionChannel>(),
  expectedRefund: real('expected_refund'),
  refundDate: text('refund_date'),
});

export const brePeriods = sqliteTable('bre_periods', {
  id: uuidPk(),
  insuredPersonId: text('insured_person_id')
    .notNull()
    .references(() => insuredPersons.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  streakYears: integer('streak_years').notNull().default(0),
  breAmount: real('bre_amount').notNull().default(0),
  projectedBre: real('projected_bre'),
});

/** Convenience grouping passed to `drizzle(client, { schema })`. */
export const schema = {
  persons,
  contracts,
  insuredPersons,
  invoices,
  invoicePositions,
  invoiceStatusEvents,
  submissions,
  brePeriods,
};

export type Schema = typeof schema;

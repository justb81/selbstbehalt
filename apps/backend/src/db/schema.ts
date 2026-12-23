// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Drizzle ORM schema — the persistent data model from docs/architecture.md §5.5.
//
// Conventions (per §5.5 and CLAUDE.md):
//   - UUID TEXT primary keys, generated app-side via `crypto.randomUUID()`.
//   - Money is REAL (EUR).
//   - `bre_structure`, `included_benefits` and `premiums` are JSON stored as TEXT.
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
  PremiumEntry,
  ProviderType,
  ReviewStatus,
  StatusTrack,
  SubmissionChannel,
  SubmissionStatus,
  TariffComponentKind,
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
  birth_date: text('birth_date'),
  created_at: createdAt(),
});

// The Hauptvertrag: insurer, contract number and the Versicherungsnehmer
// (policyholder). Tariff-specific cover lives per insured person below.
export const contracts = sqliteTable('contracts', {
  id: uuidPk(),
  policyholder_id: text('policyholder_id')
    .notNull()
    .references(() => persons.id, { onDelete: 'cascade' }),
  insurer_name: text('insurer_name').notNull(),
  contract_number: text('contract_number'),
  type: text('type').$type<ContractType>().notNull(),
  start_date: text('start_date').notNull(),
  end_date: text('end_date'),
  notes: text('notes'),
  created_at: createdAt(),
});

// A versicherte Person on a contract — the join of persons × contracts that
// carries what is the person's own on it: KVNR, term and BRE. What is covered at which
// price stands in `tariffComponents`.
// A given person may appear only once per contract: the (contract, person) pair
// is unique, so invoices and BRE periods always reference an unambiguous row.
export const insuredPersons = sqliteTable(
  'insured_persons',
  {
    id: uuidPk(),
    contract_id: text('contract_id')
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    person_id: text('person_id')
      .notNull()
      .references(() => persons.id, { onDelete: 'cascade' }),
    kvnr: text('kvnr'),
    bre_structure: text('bre_structure', { mode: 'json' }).$type<BREStructure>(),
    start_date: text('start_date'),
    end_date: text('end_date'),
    notes: text('notes'),
    created_at: createdAt(),
  },
  (table) => [
    uniqueIndex('insured_persons_contract_person_unique').on(table.contract_id, table.person_id),
  ],
);

/**
 * A Tarifbaustein: one part of an insured person's cover with its own premium, Selbstbehalt
 * and benefits. Every insured person has at least one (`routes/tariff-components.ts`).
 */
export const tariffComponents = sqliteTable(
  'tariff_components',
  {
    id: uuidPk(),
    insured_person_id: text('insured_person_id')
      .notNull()
      .references(() => insuredPersons.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<TariffComponentKind>().notNull(),
    tariff_name: text('tariff_name'),
    self_retention: real('self_retention').notNull().default(0),
    /** Whether its premium counts for the BRE. */
    bre_relevant: integer('bre_relevant', { mode: 'boolean' }).notNull().default(true),
    /** Only when added later than the cover; NULL = `insured_persons.start_date`. */
    start_date: text('start_date'),
    included_benefits: text('included_benefits', { mode: 'json' }).$type<IncludedBenefits>(),
    /** Premium history, oldest first, never empty. */
    premiums: text('premiums', { mode: 'json' }).$type<PremiumEntry[]>().notNull(),
    created_at: createdAt(),
  },
  (table) => [index('tariff_components_insured_person_idx').on(table.insured_person_id)],
);

/**
 * A practice (Arzt, Klinik, Apotheke, …) with what is needed to reach it. Created by the
 * first invoice that carries its name (`lib/providers.ts`).
 */
export const providers = sqliteTable('providers', {
  id: uuidPk(),
  name: text('name').notNull(),
  /** Preset for the next invoice; `invoices.provider_type` is what one was billed as. */
  provider_type: text('provider_type').$type<ProviderType>(),
  phone: text('phone'),
  email: text('email'),
  notes: text('notes'),
  created_at: createdAt(),
});

/** Other spellings a practice was read under, so the next scan recognises it. */
export const providerAliases = sqliteTable('provider_aliases', {
  /** `providerNameKey(alias)`: a spelling belongs to one practice only. */
  alias_key: text('alias_key').primaryKey(),
  provider_id: text('provider_id')
    .notNull()
    .references(() => providers.id, { onDelete: 'cascade' }),
  alias: text('alias').notNull(),
});

/**
 * Someone who collects the money for practices (Abrechnungsstelle). Created by the first
 * invoice that is to be paid to it (`lib/billing-services.ts`).
 */
export const billingServices = sqliteTable('billing_services', {
  id: uuidPk(),
  name: text('name').notNull(),
  phone: text('phone'),
  portal_url: text('portal_url'),
  notes: text('notes'),
  created_at: createdAt(),
});

export const invoices = sqliteTable('invoices', {
  id: uuidPk(),
  insured_person_id: text('insured_person_id')
    .notNull()
    .references(() => insuredPersons.id, { onDelete: 'cascade' }),
  invoice_date: text('invoice_date').notNull(),
  /**
   * Zahlungsziel (ISO YYYY-MM-DD, issue #288). Nullable: rows created before the
   * column existed derive it as `invoice_date` + the configured default term.
   * Not to be confused with the Zahlungsdatum, which is the `bezahlt` event's
   * `changed_at` (see `invoiceCurrentStatus.paid_on`).
   */
  payment_due_date: text('payment_due_date'),
  invoice_number: text('invoice_number'),
  /** Set on every write of the API; nullable only because SQLite could not add it otherwise. */
  provider_id: text('provider_id').references(() => providers.id, { onDelete: 'set null' }),
  /** Always the name of the linked practice (`lib/providers.ts` keeps both in step). */
  provider_name: text('provider_name').notNull(),
  provider_type: text('provider_type').$type<ProviderType>(),
  total_amount: real('total_amount').notNull(),
  /** Where the money goes; a copy per invoice, because an account can change (§5.5). */
  iban: text('iban'),
  /** Account holder; NULL = the practice itself. */
  payee_name: text('payee_name'),
  /**
   * Set while `payee_name` is someone else than the practice, and then always the one of
   * this name (`lib/billing-services.ts` keeps both in step).
   */
  billing_service_id: text('billing_service_id').references(() => billingServices.id, {
    onDelete: 'set null',
  }),
  /** Verwendungszweck; NULL = the invoice number. */
  payment_reference: text('payment_reference'),
  // Server-computed: Σ positions.eligible_amount (read-only from the client).
  eligible_amount: real('eligible_amount'),
  // No denormalised status column: the lifecycle state is derived from
  // invoice_status_events (see the invoiceCurrentStatus view).
  file_path: text('file_path'),
  ocr_raw: text('ocr_raw'),
  notes: text('notes'),
  created_at: createdAt(),
});

export const invoicePositions = sqliteTable('invoice_positions', {
  id: uuidPk(),
  invoice_id: text('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'cascade' }),
  goae_number: text('goae_number').notNull(),
  goae_category: text('goae_category').$type<GoaeCategory>(),
  /**
   * Tarif-Leistungsbereich für die Erstattung (nullable = Alt-Position vor der
   * Kategorie-Erstattung). Beim Speichern aus der Gebühren-Tabelle / Auslagen-
   * Herleitung aufgelöst.
   */
  benefit_category: text('benefit_category').$type<BenefitCategory>(),
  /** Anzahl (quantity); defaults to 1. */
  quantity: integer('quantity').notNull().default(1),
  /** Leistungsdatum (ISO YYYY-MM-DD); Pflichtfeld ab Migration 0004. */
  treatment_date: text('treatment_date').notNull(),
  description: text('description'),
  multiplier: real('multiplier').notNull(),
  base_amount: real('base_amount').notNull(),
  charged_amount: real('charged_amount').notNull(),
  /** Erstattungsfähiger Betrag je Position in EUR (nullable = noch nicht berechnet). */
  eligible_amount: real('eligible_amount'),
  /**
   * Vom Versicherer anerkannter Betrag je Position, **vor** Abzug des Selbstbehalts
   * (nullable = noch nicht abgerechnet; 0 = Ablehnung). Was davon ausgezahlt wurde,
   * leitet `lib/invoice-amounts.ts` ab.
   */
  refund_amount: real('refund_amount'),
  is_valid: integer('is_valid', { mode: 'boolean' }),
  flag_reason: text('flag_reason'),
});

/**
 * Immutable audit trail and **single source of truth** for the invoice lifecycle.
 * Every track transition (review, clarification, payment, submit, refund, or a revert
 * back to a ground state) appends a row here; the current per-track state is derived as
 * the latest event per track (see `invoiceCurrentStatus`).
 */
export const invoiceStatusEvents = sqliteTable(
  'invoice_status_events',
  {
    id: uuidPk(),
    invoice_id: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    track: text('track').$type<StatusTrack>().notNull(),
    status: text('status').$type<InvoiceStatusEventValue>().notNull(),
    changed_at: text('changed_at')
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    note: text('note'),
  },
  (table) => [
    index('invoice_status_events_invoice_track_idx').on(
      table.invoice_id,
      table.track,
      table.changed_at,
    ),
  ],
);

/**
 * Derived current lifecycle state per invoice — the latest event value of each of the
 * four tracks, falling back to the track's ground state when it has no event yet.
 * Created via migration 0011; `.existing()` tells Drizzle not to manage its DDL. Lets
 * list/stats queries filter on the current state as if it were a column.
 */
export const invoiceCurrentStatus = sqliteView('invoice_current_status', {
  invoice_id: text('invoice_id').notNull(),
  review: text('review').$type<ReviewStatus>().notNull(),
  clarification: text('clarification').$type<ClarificationStatus>().notNull(),
  payment: text('payment').$type<PaymentStatus>().notNull(),
  submission: text('submission').$type<SubmissionStatus>().notNull(),
  asked_on: text('asked_on'),
  paid_on: text('paid_on'),
}).existing();

export const submissions = sqliteTable('submissions', {
  id: uuidPk(),
  invoice_id: text('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'cascade' }),
  submitted_at: text('submitted_at'),
  submitted_via: text('submitted_via').$type<SubmissionChannel>(),
  expected_refund: real('expected_refund'),
  refund_date: text('refund_date'),
});

export const brePeriods = sqliteTable('bre_periods', {
  id: uuidPk(),
  insured_person_id: text('insured_person_id')
    .notNull()
    .references(() => insuredPersons.id, { onDelete: 'cascade' }),
  year: integer('year').notNull(),
  streak_years: integer('streak_years').notNull().default(0),
  bre_amount: real('bre_amount').notNull().default(0),
  projected_bre: real('projected_bre'),
});

/** Convenience grouping passed to `drizzle(client, { schema })`. */
export const schema = {
  persons,
  contracts,
  insuredPersons,
  tariffComponents,
  providers,
  providerAliases,
  billingServices,
  invoices,
  invoicePositions,
  invoiceStatusEvents,
  submissions,
  brePeriods,
};

export type Schema = typeof schema;

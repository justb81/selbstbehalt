// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Billing services and the invoices to be paid to them (docs/architecture.md §5.5).
//
// The account holder of an invoice finds the billing service or creates it, just as the
// name does with a practice (`providers.ts`). `invoices.payee_name` always equals the name
// of the linked billing service, which is why every rename goes through this module.

import {
  isPracticeItself,
  providerNameKey,
  type BillingService,
  type Invoice,
} from '@selbstbehalt/shared';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';

import type { Executor } from '../db/client.js';
import { billingServices, invoices } from '../db/schema.js';
import { findById } from './db-helpers.js';

export type BillingServiceRow = typeof billingServices.$inferSelect;

/** All billing services with their invoice counts, in the order of their names. */
export function loadBillingServices(db: Executor): BillingService[] {
  const counts = new Map(
    db
      .select({ id: invoices.billing_service_id, count: sql<number>`count(*)` })
      .from(invoices)
      .groupBy(invoices.billing_service_id)
      .all()
      .map(({ id, count }) => [id, count]),
  );
  return db
    .select()
    .from(billingServices)
    .all()
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map((row) => ({ ...row, invoice_count: counts.get(row.id) ?? 0 }));
}

/** The billing service of exactly this name, however it is typed. */
export function findBillingServiceByName(
  db: Executor,
  name: string,
): BillingServiceRow | undefined {
  const key = providerNameKey(name);
  return db
    .select()
    .from(billingServices)
    .all()
    .find((service) => providerNameKey(service.name) === key);
}

/** The one the latest invoice with this IBAN was to be paid to. */
function findBillingServiceByIban(db: Executor, iban: string): BillingServiceRow | undefined {
  const row = db
    .select({ id: invoices.billing_service_id })
    .from(invoices)
    .where(and(eq(invoices.iban, iban), isNotNull(invoices.billing_service_id)))
    .orderBy(desc(invoices.invoice_date))
    .limit(1)
    .get();
  return row && findById(db, billingServices, row.id!);
}

/** Rename a billing service on all its invoices. */
export function renameBillingService(
  db: Executor,
  service: BillingServiceRow,
  name: string,
): BillingServiceRow {
  db.update(invoices)
    .set({ payee_name: name })
    .where(eq(invoices.billing_service_id, service.id))
    .run();
  return db
    .update(billingServices)
    .set({ name })
    .where(eq(billingServices.id, service.id))
    .returning()
    .get()!;
}

/**
 * The billing service an invoice is to be paid to, `undefined` when it is the practice
 * itself. One account has one holder: another name for a known IBAN corrects the old one.
 */
export function assignBillingService(
  db: Executor,
  { payee_name, provider_name, iban }: Pick<Invoice, 'payee_name' | 'provider_name' | 'iban'>,
  current?: BillingServiceRow,
): BillingServiceRow | undefined {
  if (!payee_name || isPracticeItself(payee_name, provider_name)) return undefined;
  const named = findBillingServiceByName(db, payee_name);
  if (named && named.id !== current?.id) return named;
  const known = named ?? (iban ? findBillingServiceByIban(db, iban) : undefined);
  if (!known) return db.insert(billingServices).values({ name: payee_name }).returning().get();
  return known.name === payee_name ? known : renameBillingService(db, known, payee_name);
}

/**
 * Hand the invoices of `source` over to `target` and delete it. The contact details of
 * `target` win, but nothing someone entered is lost where it has none.
 */
export function mergeBillingServices(
  db: Executor,
  target: BillingServiceRow,
  source: BillingServiceRow,
): void {
  db.update(invoices)
    .set({ billing_service_id: target.id, payee_name: target.name })
    .where(eq(invoices.billing_service_id, source.id))
    .run();
  db.update(billingServices)
    .set({
      phone: target.phone ?? source.phone,
      portal_url: target.portal_url ?? source.portal_url,
      notes: [target.notes, source.notes].filter(Boolean).join('\n') || null,
    })
    .where(eq(billingServices.id, target.id))
    .run();
  db.delete(billingServices).where(eq(billingServices.id, source.id)).run();
}

/** Drop a billing service that lost its last invoice, unless someone entered something. */
export function removeBillingServiceIfUnused(db: Executor, id: string): void {
  const service = findById(db, billingServices, id);
  if (!service || service.phone || service.portal_url || service.notes) return;
  const used = db
    .select({ id: invoices.id })
    .from(invoices)
    .where(eq(invoices.billing_service_id, id))
    .limit(1)
    .get();
  if (!used) db.delete(billingServices).where(eq(billingServices.id, id)).run();
}

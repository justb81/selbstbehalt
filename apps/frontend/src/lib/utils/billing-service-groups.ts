// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the invoices say about the billing services they are to be paid to
// (docs/architecture.md §5.2). Name and link come from the invoices themselves, whose
// `payee_name` always equals the name of the linked billing service.

import type { BillingService, Invoice } from '@selbstbehalt/shared';

const latestFirst = (a: Invoice, b: Invoice) => b.invoice_date.localeCompare(a.invoice_date);

export interface BillingServiceGroup {
  service: Pick<BillingService, 'id' | 'name'>;
  /** Number of practices with a matching invoice, 0 for a service without any invoice. */
  practices: number;
}

/**
 * The billing services of the matching invoices, in the given order. With `includeUnused`
 * also those without any invoice; nothing else would lead to them.
 */
export function groupByBillingService<T extends Invoice>(
  services: readonly BillingService[],
  invoices: readonly T[],
  { matches, includeUnused }: { matches: (invoice: T) => boolean; includeUnused: boolean },
): BillingServiceGroup[] {
  const practices = new Map<string | null, Set<string | null>>();
  for (const { billing_service_id: id, provider_id } of invoices.filter(matches)) {
    practices.set(id, (practices.get(id) ?? new Set()).add(provider_id));
  }
  return services.flatMap(({ id, name, invoice_count }) => {
    const count = practices.get(id)?.size ?? 0;
    if (count === 0 && !(includeUnused && invoice_count === 0)) return [];
    return [{ service: { id, name }, practices: count }];
  });
}

/** Who collects the money for a practice, the one of its latest invoice first. */
export function billingServicesOf(
  providerId: string,
  invoices: readonly Invoice[],
): Pick<BillingService, 'id' | 'name'>[] {
  const services = new Map<string, string>();
  for (const invoice of [...invoices].sort(latestFirst)) {
    const { provider_id, billing_service_id: id, payee_name } = invoice;
    if (provider_id === providerId && id && payee_name && !services.has(id)) {
      services.set(id, payee_name);
    }
  }
  return [...services].map(([id, name]) => ({ id, name }));
}

export interface PaidAccount {
  iban: string;
  /** Day of the latest payment to it, `null` if it was recorded without one. */
  paidOn: string | null;
}

/**
 * The accounts money has gone to, the one paid last first. An IBAN that is only printed on
 * an unpaid invoice is not among them, for it may be a forged one.
 */
export function paidAccounts(serviceId: string, invoices: readonly Invoice[]): PaidAccount[] {
  const accounts = new Map<string, string | null>();
  for (const { billing_service_id, iban, status } of invoices) {
    if (billing_service_id !== serviceId || !iban || status.payment !== 'bezahlt') continue;
    const latest = accounts.get(iban) ?? null;
    accounts.set(iban, (status.paid_on ?? '') > (latest ?? '') ? status.paid_on : latest);
  }
  return [...accounts]
    .map(([iban, paidOn]) => ({ iban, paidOn }))
    .sort((a, b) => (b.paidOn ?? '').localeCompare(a.paidOn ?? ''));
}

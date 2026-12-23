// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * The cross-invoice input of the Erstattungs-Engine (§8.4): how much of a tariff
 * cap the insured person's **other** invoices already used up.
 *
 * Without it every invoice is computed as if nothing had ever been reimbursed,
 * so a `jahr`/`lebenslang` limit or the Zahnstaffel only ever binds *within* a
 * single invoice and the resulting `eligible_amount` overstates what the tariff
 * pays (issue #370).
 *
 * ## Windows
 *
 * A cap's scope decides which invoices count as "prior":
 *
 * | Window           | Positions counted                                      |
 * | ---------------- | ------------------------------------------------------ |
 * | `jahr`           | per Leistungsjahr of the `treatment_date`              |
 * | `lebenslang`     | the whole history                                      |
 * | `annual_staffel` | `treatment_date` on/after the start of the area's cover |
 *
 * ## Which amount counts
 *
 * Per position, the realised `refund_amount` once the insurer has reimbursed
 * (`submission = erstattet`), otherwise the engine's own `eligible_amount`
 * estimate — the same "actual beats estimate" rule the Günstigerprüfung uses in
 * `aggregateByYear`. Unreviewed invoices (`review = neu`) are skipped: their
 * positions are not confirmed yet and must not consume someone else's cap.
 *
 * Pure and deterministic — the coverage start is injected.
 */

import { isBefore } from 'date-fns';
import {
  roundCents,
  toCalendarDate,
  type BenefitCategory,
  type Cover,
  type DateInput,
  type GoaeCategory,
  type InvoiceStatus,
  type ProviderType,
  leistungsjahrOf,
} from '@selbstbehalt/shared';

import { resolveInvoiceBenefitCategories } from './benefit-category';
import type { CategoryAmounts, PriorClaims } from './erstattungs-engine';

/** What a stored position must expose to be counted towards a cap. */
export interface PriorClaimsPosition {
  goae_category?: GoaeCategory | null;
  benefit_category?: BenefitCategory | null;
  /** Leistungsdatum (ISO YYYY-MM-DD) — decides the `jahr` and `annual_staffel` windows. */
  treatment_date: string;
  charged_amount: number;
  eligible_amount?: number | null;
  refund_amount?: number | null;
}

/** What a stored invoice must expose to contribute prior claims. */
export interface PriorClaimsInvoice {
  id: string;
  /** Drives the whole-invoice fallback of {@link resolveInvoiceBenefitCategories} for legacy rows. */
  provider_type?: ProviderType | null;
  /** Only the review and submission tracks matter here. */
  status: Pick<InvoiceStatus, 'review' | 'submission'>;
  positions: PriorClaimsPosition[];
}

/** Inputs for {@link aggregatePriorClaims}. */
export interface PriorClaimsInput {
  /**
   * All invoices of the insured person — including the one being computed, which
   * is removed via {@link excludeInvoiceId} so it never consumes its own cap.
   */
  invoices: PriorClaimsInvoice[];
  /** Id of the invoice being computed; `null`/absent while capturing a new one. */
  excludeInvoiceId?: string | null;
  /** Start of the person's cover (`insured_persons.start_date`) — opens the `annual_staffel` window. */
  coverageStart: DateInput;
  /** Benefit areas whose Tarifbaustein was added later, with its start (`coverOf`). */
  laterStarts?: Cover['laterStarts'];
}

/**
 * Aggregate the person's other invoices into the per-window, per-category volume
 * the Erstattungs-Engine subtracts from a cap.
 */
export function aggregatePriorClaims(input: PriorClaimsInput): Required<PriorClaims> {
  const startOf = (category: BenefitCategory) =>
    toCalendarDate(input.laterStarts?.[category] ?? input.coverageStart);
  const jahr: Partial<Record<number, CategoryAmounts>> = {};
  const lebenslang: CategoryAmounts = {};
  const annualStaffel: CategoryAmounts = {};

  for (const invoice of input.invoices) {
    if (invoice.id === input.excludeInvoiceId) continue;
    if (invoice.status.review === 'neu') continue;

    const categories = resolveInvoiceBenefitCategories(invoice.positions, invoice.provider_type);
    const reimbursed = invoice.status.submission === 'erstattet';
    for (const [i, pos] of invoice.positions.entries()) {
      const amount = reimbursed ? (pos.refund_amount ?? 0) : (pos.eligible_amount ?? 0);
      if (amount === 0) continue;
      const category = categories[i]!;
      const treatment = toCalendarDate(pos.treatment_date);

      add(lebenslang, category, amount);
      add((jahr[leistungsjahrOf(treatment)] ??= {}), category, amount);
      if (!isBefore(treatment, startOf(category))) add(annualStaffel, category, amount);
    }
  }

  return { jahr, lebenslang, annual_staffel: annualStaffel };
}

function add(target: CategoryAmounts, category: BenefitCategory, amount: number): void {
  target[category] = roundCents((target[category] ?? 0) + amount);
}

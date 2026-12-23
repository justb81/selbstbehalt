// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the insurer actually paid out per invoice, and what is left with the user.
//
// `invoice_positions.refund_amount` is the **anerkannte** amount — before the
// Selbstbehalt (§8.5.1). As long as the yearly Selbstbehalt is not used up, the
// insurer credits that amount against it instead of transferring money. How much of
// it was paid out therefore depends on every other reimbursed invoice of the same
// person and Leistungsjahr, so it is derived on read: a stored copy would go stale as
// soon as a sibling invoice, a refund or the Selbstbehalt itself changes. Each
// Tarifbaustein has its own Selbstbehalt; `componentFor` says which one a position uses.

import { componentFor, roundCents } from '@selbstbehalt/shared';
import { and, eq, sql } from 'drizzle-orm';

import type { Database } from '../db/client.js';
import { invoiceCurrentStatus, invoicePositions, invoices, submissions } from '../db/schema.js';
import { loadComponents } from './insured-persons.js';

/** Leistungsjahr extracted from `treatment_date` (`YYYY-MM-DD` → `YYYY`). */
export const TREATMENT_YEAR = sql<number>`cast(substr(${invoicePositions.treatment_date}, 1, 4) as integer)`;

/** The anerkannte sum of one reimbursed invoice within one Leistungsjahr and component. */
export interface RecognisedShare {
  invoiceId: string;
  componentId: string;
  year: number;
  /** Σ `refund_amount` — before the Selbstbehalt. */
  amount: number;
  /** Yearly Selbstbehalt of the component. */
  selfRetention: number;
}

export interface InvoiceAmounts {
  /** What the insurer transferred, i.e. after the Selbstbehalt. */
  payout: number;
  /** Σ `charged_amount` − {@link payout}. */
  selfPaid: number;
}

/**
 * Uses up each component's Selbstbehalt per Leistungsjahr in the order the shares are
 * given (= the order the insurer settled them) and returns the payout per invoice.
 * An invoice spanning several Leistungsjahre draws on each year's Selbstbehalt.
 */
export function allocatePayouts(shares: RecognisedShare[]): Map<string, number> {
  const remaining = new Map<string, number>();
  const payouts = new Map<string, number>();
  for (const share of shares) {
    const key = `${share.componentId}:${share.year}`;
    const open = remaining.get(key) ?? share.selfRetention;
    const credited = Math.min(open, share.amount);
    remaining.set(key, roundCents(open - credited));
    payouts.set(
      share.invoiceId,
      roundCents((payouts.get(share.invoiceId) ?? 0) + share.amount - credited),
    );
  }
  return payouts;
}

/**
 * {@link InvoiceAmounts} by invoice id, for all invoices with positions — or only
 * those of one insured person. Three queries regardless of the number of invoices.
 */
export function loadInvoiceAmounts(
  db: Database,
  insuredPersonId?: string,
): Map<string, InvoiceAmounts> {
  const ofPerson = insuredPersonId ? eq(invoices.insured_person_id, insuredPersonId) : undefined;

  const recognised = db
    .select({
      invoiceId: invoices.id,
      insuredPersonId: invoices.insured_person_id,
      category: invoicePositions.benefit_category,
      year: TREATMENT_YEAR,
      amount: sql<number>`coalesce(sum(${invoicePositions.refund_amount}), 0)`,
    })
    .from(invoicePositions)
    .innerJoin(invoices, eq(invoices.id, invoicePositions.invoice_id))
    .innerJoin(invoiceCurrentStatus, eq(invoiceCurrentStatus.invoice_id, invoices.id))
    .leftJoin(submissions, eq(submissions.invoice_id, invoices.id))
    .where(and(eq(invoiceCurrentStatus.submission, 'erstattet'), ofPerson))
    .groupBy(invoices.id, TREATMENT_YEAR, invoicePositions.benefit_category)
    .orderBy(
      sql`coalesce(${submissions.refund_date}, ${invoices.invoice_date})`,
      invoices.invoice_date,
      invoices.created_at,
      invoices.id,
    )
    .all();
  const components = loadComponents(db, insuredPersonId ? [insuredPersonId] : undefined);
  const payouts = allocatePayouts(
    recognised.map(({ insuredPersonId, category, ...share }) => {
      const component = componentFor(components.get(insuredPersonId) ?? [], category);
      return {
        ...share,
        componentId: component?.id ?? insuredPersonId,
        selfRetention: component?.self_retention ?? 0,
      };
    }),
  );

  const charged = db
    .select({
      invoiceId: invoicePositions.invoice_id,
      amount: sql<number>`sum(${invoicePositions.charged_amount})`,
    })
    .from(invoicePositions)
    .innerJoin(invoices, eq(invoices.id, invoicePositions.invoice_id))
    .where(ofPerson)
    .groupBy(invoicePositions.invoice_id)
    .all();

  return new Map(
    charged.map((row) => {
      const payout = payouts.get(row.invoiceId) ?? 0;
      return [row.invoiceId, { payout, selfPaid: roundCents(row.amount - payout) }];
    }),
  );
}

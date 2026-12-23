// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// What becomes of the amount the insurer recognised, shown while it is being entered
// (docs/architecture.md §5.2). The saved figures come from the server, which settles all
// invoices of a person in the order of their statements. This preview assumes that the
// statement at hand is the latest one, which holds for a first entry.

import {
  componentFor,
  leistungsjahrOf,
  roundCents,
  type InsuredPerson,
  type InvoicePosition,
  type InvoiceWithPositions,
} from '@selbstbehalt/shared';

import { aggregateByYear, emptyYear, settleYear } from './guenstiger-pruefung.js';
import { referenceLeistungsjahr } from './today-tasks.js';

export interface SettlementPreview {
  /** Credited against the Selbstbehalt instead of being paid out. */
  credited: number;
  /** Transferred to the user. */
  paidOut: number;
  /** The Leistungsjahr the bar describes — the one carrying most of the invoice. */
  year: number;
  /** Yearly Selbstbehalt of the Tarifbaustein that covers most of the invoice in that year. */
  deductible: number;
  /** How much of it is used up once this statement is in. */
  deductibleUsed: number;
  /** Nothing that counts is paid out for the invoice's years, so the premium refund stays. */
  streakHolds: boolean;
}

/** The component that covers most of the billed amount of a year. */
function leadingComponent(
  invoice: InvoiceWithPositions,
  components: InsuredPerson['components'],
  year: number,
): number {
  const charged = components.map(() => 0);
  for (const position of invoice.positions) {
    if (leistungsjahrOf(position.treatment_date) !== year) continue;
    const component = componentFor(components, position.benefit_category);
    if (component) charged[components.indexOf(component)]! += position.charged_amount;
  }
  return charged.indexOf(Math.max(...charged));
}

export function previewSettlement({
  invoice,
  refunds,
  history,
  components,
}: {
  invoice: InvoiceWithPositions;
  /** The recognised amount per position, as it would be saved. */
  refunds: readonly Pick<InvoicePosition, 'id' | 'refund_amount'>[];
  /** All invoices of the person; the one being settled is left out of the sums. */
  history: readonly InvoiceWithPositions[];
  /** The person's Tarifbausteine, each with a Selbstbehalt of its own. */
  components: InsuredPerson['components'];
}): SettlementPreview {
  const refundOf = new Map(refunds.map((row) => [row.id, row.refund_amount]));
  const settled = {
    status: { review: 'geprüft', submission: 'erstattet' } as const,
    positions: invoice.positions.map((position) => ({
      ...position,
      refund_amount: refundOf.get(position.id),
    })),
  };
  const others = history.filter((other) => other.id !== invoice.id);
  const before = aggregateByYear(others, components);
  const after = aggregateByYear([...others, settled], components);

  const recognisedIn = (years: typeof after, year: number) =>
    years.find((row) => row.year === year)?.components ?? emptyYear(components);
  const paidOutOf = (years: typeof after, year: number) =>
    settleYear(recognisedIn(years, year).map((part) => ({ ...part, R_Y: part.alreadyReimbursed })))
      .refundAfterDeductible;

  const own = aggregateByYear([settled], components);
  const total = own.reduce((sum, row) => sum + settleYear(row.components).alreadyReimbursed, 0);
  const paidOut = roundCents(
    own.reduce((sum, { year }) => sum + paidOutOf(after, year) - paidOutOf(before, year), 0),
  );

  const year = referenceLeistungsjahr(invoice.positions, invoice.invoice_date);
  const leading = recognisedIn(after, year)[leadingComponent(invoice, components, year)];
  const deductible = leading?.selfRetention ?? 0;
  return {
    credited: roundCents(total - paidOut),
    paidOut,
    year,
    deductible,
    deductibleUsed: Math.min(deductible, leading?.alreadyReimbursed ?? 0),
    streakHolds: own.every((row) => !settleYear(recognisedIn(after, row.year)).alreadyBroken),
  };
}

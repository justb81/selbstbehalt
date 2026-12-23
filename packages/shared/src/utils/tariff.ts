// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reading a person's cover, which is made up of components (§5.5 `tariff_components`):
// which premium applies when, which component pays for a position, what the tariff covers.
// Backend and frontend settle the Selbstbehalt with the same {@link componentFor}, so
// payouts and recommendation cannot disagree about whose Selbstbehalt a position uses.
//
// Pure and deterministic: every reference date is injected.

import {
  tariffComponentKindValues,
  type BenefitCategory,
  type TariffComponentKind,
} from '../enums.js';
import type { IncludedBenefits } from '../schemas/included-benefits.js';
import type { PremiumEntry, TariffComponent } from '../schemas/tariff-component.js';
import { toCalendarDate, type DateInput } from './bre.js';
import { roundCents } from './money.js';

/** What a component is called on its own page. */
export const TARIFF_COMPONENT_LABELS: Record<TariffComponentKind, string> = {
  kranken: 'Krankenversicherung',
  ambulant: 'Ambulante Versicherung',
  stationaer: 'Krankenhausversicherung',
  zahn: 'Zahnversicherung',
  pflege: 'Pflegeversicherung',
  ausland: 'Auslandsversicherung',
  tagegeld: 'Tagegeldversicherung',
  sonstiges: 'Weiterer Baustein',
};

/** The same where several stand in one line. */
export const TARIFF_COMPONENT_SHORT_LABELS: Record<TariffComponentKind, string> = {
  kranken: 'Kranken',
  ambulant: 'Ambulant',
  stationaer: 'Krankenhaus',
  zahn: 'Zahn',
  pflege: 'Pflege',
  ausland: 'Ausland',
  tagegeld: 'Tagegeld',
  sonstiges: 'Weiterer',
};

/** Kinds that never pay a doctor's bill at home, so they need no benefits to be complete. */
const WITHOUT_INVOICES: readonly TariffComponentKind[] = ['pflege', 'ausland', 'tagegeld'];

/** Whether invoices are submitted to a component of this kind. */
export const paysInvoices = (kind: TariffComponentKind): boolean =>
  !WITHOUT_INVOICES.includes(kind);

/** The order in which components are listed. The first one is the main component. */
export function compareComponents(
  a: Pick<TariffComponent, 'kind' | 'created_at' | 'id'>,
  b: Pick<TariffComponent, 'kind' | 'created_at' | 'id'>,
): number {
  return (
    tariffComponentKindValues.indexOf(a.kind) - tariffComponentKindValues.indexOf(b.kind) ||
    a.created_at.localeCompare(b.created_at) ||
    a.id.localeCompare(b.id)
  );
}

/** What a person is insured with in one line: the tariff names, or the kind without one. */
export function tariffSummary(
  components: readonly Pick<TariffComponent, 'kind' | 'tariff_name'>[],
): string {
  return components
    .map(({ kind, tariff_name }) => tariff_name?.trim() || TARIFF_COMPONENT_SHORT_LABELS[kind])
    .join(', ');
}

// ── Premiums ─────────────────────────────────────────────────────────────────

/**
 * The entry that applies on a day: the latest one that has begun. Before the first entry
 * it is the first one, the closest thing known about that time.
 */
export function premiumEntryAt(premiums: readonly PremiumEntry[], date: DateInput): PremiumEntry {
  const day = toCalendarDate(date);
  const begun = premiums.filter((entry) => toCalendarDate(entry.valid_from) <= day);
  // `premiums` is stored oldest first and never empty.
  return begun.at(-1) ?? premiums[0]!;
}

type WithPremiums = Pick<TariffComponent, 'premiums'>;

/** What the components cost together per month on a day. */
export function monthlyPremiumAt(components: readonly WithPremiums[], date: DateInput): number {
  return roundCents(
    components.reduce((sum, c) => sum + premiumEntryAt(c.premiums, date).monthly_premium, 0),
  );
}

/**
 * The monthly premium a refund for `year` is calculated from: that of the components that
 * count for it, as it stood at the end of the year.
 */
export function brePremiumOfYear(
  components: readonly (WithPremiums & Pick<TariffComponent, 'bre_relevant'>)[],
  year: number,
): number {
  return monthlyPremiumAt(
    components.filter((c) => c.bre_relevant),
    `${year}-12-31`,
  );
}

// ── Benefits ─────────────────────────────────────────────────────────────────

/**
 * The component that pays for a benefit area: the one that lists it. What none lists, and a
 * position without an area, is settled with the main component. Returns `undefined` only
 * without any components.
 */
export function componentFor<T extends Pick<TariffComponent, 'included_benefits'>>(
  components: readonly T[],
  category: BenefitCategory | null | undefined,
): T | undefined {
  return (
    components.find((c) => c.included_benefits?.benefits.some((b) => b.category === category)) ??
    components[0]
  );
}

/** A benefit area that two of the components list. Only one of them can pay for it. */
export function duplicateBenefitCategory(
  components: readonly Pick<TariffComponent, 'included_benefits'>[],
): BenefitCategory | undefined {
  const categories = components.flatMap((c) =>
    (c.included_benefits?.benefits ?? []).map((b) => b.category),
  );
  return categories.find((category, i) => categories.indexOf(category) !== i);
}

/** What the reimbursement engine needs to know about a person's cover (§8.4). */
export interface Cover {
  benefits: IncludedBenefits;
  /** Start of the cover, from which waiting periods and the Zahnstaffel count. */
  coverageStart: string;
  /** The start of areas whose component was added later. */
  laterStarts: Partial<Record<BenefitCategory, string>>;
}

/**
 * The cover of an insured person, `null` while it is unknown: without a start date, or as
 * long as a component that pays invoices has no benefits entered. An area no component
 * lists is known to be reimbursed with nothing, so a missing one must not look like that.
 */
export function coverOf(person: {
  start_date?: string | null;
  components: readonly Pick<TariffComponent, 'kind' | 'start_date' | 'included_benefits'>[];
}): Cover | null {
  const { start_date, components } = person;
  const known = components.filter((c) => c.included_benefits);
  if (!start_date || known.length === 0) return null;
  if (components.some((c) => paysInvoices(c.kind) && !c.included_benefits)) return null;
  const laterStarts: Cover['laterStarts'] = {};
  for (const component of known) {
    if (!component.start_date) continue;
    for (const { category } of component.included_benefits!.benefits) {
      laterStarts[category] = component.start_date;
    }
  }
  return {
    benefits: { benefits: known.flatMap((c) => c.included_benefits!.benefits) },
    coverageStart: start_date,
    laterStarts,
  };
}

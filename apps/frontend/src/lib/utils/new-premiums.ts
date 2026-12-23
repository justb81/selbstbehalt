// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// „Neue Beiträge" (docs/architecture.md §5.2): what the yearly letter of the insurer changes,
// for every person and component of a contract at once.
//
// Pure and deterministic: the reference date is injected.

import {
  premiumEntryAt,
  toCalendarDate,
  toIsoDate,
  type InsuredPerson,
  type TariffComponent,
} from '@selbstbehalt/shared';
import { subDays } from 'date-fns';

/**
 * The 1 January the letter is most likely about: it comes in late autumn, and whoever
 * enters it in the first half of a year is catching up.
 */
export function likelyPremiumStart(asOf: Date): string {
  const year = asOf.getFullYear() + (asOf.getMonth() < 6 ? 0 : 1);
  return `${year}-01-01`;
}

export interface PremiumRow {
  component: TariffComponent;
  /** The premium up to the day before. */
  before: number;
  /** What is stored for the day so far: `before`, or an entry that is now corrected. */
  stored: number;
}

export interface PremiumGroup {
  person: InsuredPerson;
  rows: PremiumRow[];
}

/** Everyone still insured on `validFrom`, with the components that have begun by then. */
export function premiumGroups(
  persons: readonly InsuredPerson[],
  validFrom: string,
): PremiumGroup[] {
  const dayBefore = toIsoDate(subDays(toCalendarDate(validFrom), 1));
  return persons
    .filter(({ end_date }) => !end_date || end_date >= validFrom)
    .map((person) => ({
      person,
      rows: person.components
        .filter(({ start_date }) => !start_date || start_date <= validFrom)
        .map((component) => ({
          component,
          before: premiumEntryAt(component.premiums, dayBefore).monthly_premium,
          stored: premiumEntryAt(component.premiums, validFrom).monthly_premium,
        })),
    }))
    .filter(({ rows }) => rows.length > 0);
}

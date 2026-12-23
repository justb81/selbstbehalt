// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The premium refund of an insured person in words and as a form (docs/architecture.md
// §5.2, §5.5 `bre_structure`). What a level is worth is calculated in `packages/shared`.
//
// Pure and deterministic: the reference date is injected.

import {
  brePremiumOfYear,
  formatEur,
  getCurrentStreakYears,
  getNextLevel,
  getProjectedBRE,
  leistungsjahrOf,
  type BRELevel,
  type BREStructure,
  type InsuredPerson,
} from '@selbstbehalt/shared';

import { count } from './today-tasks.js';

/** The two ways an insurer words a refund: in monthly premiums or as a fixed amount. */
export type RefundUnit = 'premiums' | 'euro';

const unitOf = (level: BRELevel): RefundUnit =>
  level.fixed_amount_eur === undefined ? 'premiums' : 'euro';

/** 2 × 75 % of a premium are the same as 1.5 premiums. */
const premiumsOf = ({ bre_years = 0, pct_of_premium = 0 }: BRELevel): number =>
  Number(((bre_years * pct_of_premium) / 100).toFixed(4));

const sorted = (levels: readonly BRELevel[]) =>
  levels.toSorted((a, b) => a.claim_free_years - b.claim_free_years);

export function formatPremiums(n: number): string {
  return `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} ${n === 1 ? 'Beitrag' : 'Beiträge'}`;
}

/** The whole ladder in a few words, e.g. „1 bis 3 Beiträge". */
export function ladderSummary(bre: BREStructure | null | undefined): string {
  if (!bre) return 'keine';
  const units = new Set(bre.levels.map(unitOf));
  if (units.size > 1) return count(bre.levels.length, 'Stufe', 'Stufen');

  const inEuro = units.has('euro');
  const values = bre.levels.map((level) => (inEuro ? level.fixed_amount_eur! : premiumsOf(level)));
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const last = inEuro ? formatEur(max) : formatPremiums(max);
  if (min === max) return last;
  const first = inEuro ? formatEur(min) : min.toLocaleString('de-DE', { maximumFractionDigits: 2 });
  return `${first} bis ${last}`;
}

/** Where someone stands on the ladder today. */
export interface RefundStanding {
  label: string;
  detail: string;
  /** `null` when nothing is paid for this year. */
  amount: number | null;
}

export function refundStanding(
  insured: Pick<InsuredPerson, 'bre_structure' | 'components'>,
  /** This year's recognised amounts have used up the Selbstbehalt. */
  streakBroken: boolean,
  asOf: Date,
): RefundStanding | null {
  const bre = insured.bre_structure;
  if (!bre) return null;
  const year = leistungsjahrOf(asOf);
  if (streakBroken) {
    return {
      label: `Rückerstattung ${year}`,
      detail: 'Entfällt, weil die Kasse in diesem Jahr etwas auszahlt.',
      amount: null,
    };
  }

  const amount = getProjectedBRE(bre, brePremiumOfYear(insured.components, year), asOf);
  const next = getNextLevel(bre, asOf);
  const inYears = next && `in ${count(next.yearsRemaining, 'Jahr', 'Jahren')}`;
  const streak = getCurrentStreakYears(bre, asOf);
  const reached = bre.levels.filter((level) => level.claim_free_years <= streak).length;
  if (reached === 0) {
    return { label: 'Rückerstattung in Aussicht', detail: `Erste Stufe ${inYears}`, amount };
  }
  return {
    label: 'Rückerstattung jetzt',
    detail: `Stufe ${reached} von ${bre.levels.length}, ${inYears ? `nächste ${inYears}` : 'mehr gibt es nicht'}`,
    amount,
  };
}

// ── The form ─────────────────────────────────────────────────────────────────

/** One level as it is entered: how much is paid back after so many years. */
export interface LadderStep {
  years: number;
  premiums: number | null;
  euro: number | null;
}

export interface LadderForm {
  unit: RefundUnit;
  steps: LadderStep[];
}

/** What the form starts with. In a ladder with both units the fixed amounts are asked for anew. */
export function ladderForm(bre: BREStructure | null | undefined): LadderForm {
  if (!bre) return { unit: 'premiums', steps: [{ years: 1, premiums: 1, euro: null }] };
  const levels = sorted(bre.levels);
  return {
    unit: levels.every((level) => unitOf(level) === 'euro') ? 'euro' : 'premiums',
    steps: levels.map((level) => ({
      years: level.claim_free_years,
      premiums: unitOf(level) === 'premiums' ? premiumsOf(level) : null,
      euro: level.fixed_amount_eur ?? null,
    })),
  };
}

/** Another level, one year and one premium above the last one. */
export function nextStep(steps: readonly LadderStep[]): LadderStep {
  const last = steps.at(-1);
  return {
    years: (last?.years ?? 0) + 1,
    premiums: (last?.premiums ?? 0) + 1,
    euro: last?.euro ?? null,
  };
}

/** The entered levels, or `null` when one of them has no amount. */
export function ladderLevels({ unit, steps }: LadderForm): BRELevel[] | null {
  const levels: BRELevel[] = [];
  for (const { years, premiums, euro } of steps) {
    if (unit === 'euro') {
      if (euro === null) return null;
      levels.push({ claim_free_years: years, fixed_amount_eur: euro });
    } else {
      if (premiums === null) return null;
      levels.push({ claim_free_years: years, bre_years: premiums, pct_of_premium: 100 });
    }
  }
  return levels;
}

/** „Nach 1 Jahr", and „Ab 3 Jahren" for the last level, which stays. */
export function stepLabel({ years }: LadderStep, isLast: boolean): string {
  return `${isLast && years > 1 ? 'Ab' : 'Nach'} ${count(years, 'Jahr', 'Jahren')}`;
}

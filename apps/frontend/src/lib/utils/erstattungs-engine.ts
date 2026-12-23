// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Erstattungs-Engine — turns the tariff-specific `included_benefits` of an
 * insured person's Tarifbausteine plus the checked invoice positions into the concrete
 * reimbursable amount `R` (`eligible_amount`). It closes the gap between the
 * GOÄ parser (#16) and the Günstigerprüfung (#18, which takes `R` as given).
 *
 * One input per architecture §8.4. Pure and deterministic — both the invoice date and
 * the coverage start are injected, so there is no hidden `Date.now()` and
 * results are fully reproducible in tests.
 *
 * ## Per-category pipeline (architecture §8.4)
 *
 * Positions are grouped by their {@link BenefitCategory}; for each group the
 * matching `included_benefits` block is applied in order. A category with **no**
 * matching block is not a covered benefit at all and yields 0 € — that is how a
 * benefit area the tariff never reimburses (a Sanitätshaus-Rechnung under
 * `hilfsmittel` in a tariff that does not cover them) stays out of `R_Y`, the
 * Selbstbehalt and the Günstigerprüfung while its cost is still recorded in full.
 *
 *  1. **Wartezeit** — invoice before `coverageStart + waiting_period_months` ⇒
 *     nothing reimbursable (`cappedBy: 'waiting_period'`). An area in `laterStarts`
 *     counts from its own start, before which it is not covered at all.
 *  2. **Schwellen-Staffel (`tiers`)** — split the amount into tranches along the
 *     `up_to` thresholds, reimburse each at its `pct`. No `tiers` ⇒ 100 % base.
 *  3. **Beihilfe** — with `beihilfe_satz > 0` the tariff only covers the residual
 *     quota `100 % − beihilfe_satz` (the Beihilfe carries the rest separately).
 *  4. **Summengrenzen (`limits`)** — cap per `behandlung` / `jahr` /
 *     `lebenslang`, optionally age-bound; the `jahr` and `lebenslang` caps net of
 *     the matching {@link ErstattungInput.priorClaims} window.
 *  5. **Aufbaujahres-Staffel (`annual_staffel`)** — cap at the cumulative limit
 *     of the relevant policy year, net of `priorClaims.annual_staffel`.
 *
 * The result's `eligibleAmount` feeds the Günstigerprüfung as `erstattungsBetrag`
 * (= `R`); the `byCategory` breakdown explains how each category got there.
 */

import { addMonths, differenceInYears, isBefore } from 'date-fns';
import {
  BENEFIT_CATEGORY_LABELS,
  BENEFIT_LIMIT_SCOPE_LABELS,
  leistungsjahrOf,
  roundCents,
  toCalendarDate,
  type AnnualStaffelEntry,
  type BenefitCategory,
  type BenefitLimit,
  type BenefitTier,
  type Cover,
  type DateInput,
  type IncludedBenefit,
  type IncludedBenefits,
} from '@selbstbehalt/shared';
import { distributeCentsProportionally } from './proportional-cents';

/** The day from which a benefit area is covered. */
const startOf = (category: BenefitCategory, input: ErstattungInput): Date =>
  toCalendarDate(input.laterStarts?.[category] ?? input.coverageStart);

/** A single invoice position reduced to what the engine needs. */
export interface ErstattungPosition {
  /**
   * Benefit area this position falls into — `ParsedPosition.benefitCategory`
   * from the fee schedule, after any ambulant→stationär context override the
   * caller applies (the table only knows the schedule-derivable default).
   */
  category: BenefitCategory;
  /** Amount billed for this position in EUR (`ParsedPosition.chargedAmount`). */
  chargedAmount: number;
  /**
   * Leistungsdatum (ISO YYYY-MM-DD) of this position. It decides every
   * date-bound rule: waiting period, patient age, Leistungsjahr and policy year.
   * Missing ⇒ `ErstattungInput.invoiceDate` stands in.
   */
  treatmentDate?: DateInput;
}

/** EUR per benefit area; a missing category counts as 0. */
export type CategoryAmounts = Partial<Record<BenefitCategory, number>>;

/**
 * Volume already used up by the insured person's other invoices
 * (`utils/prior-claims.ts`), per window a cap is measured over. A missing entry
 * counts as 0. `behandlung`-scoped limits need no window: they only see this invoice.
 */
export interface PriorClaims {
  /** The `jahr` limit scope, keyed by Leistungsjahr: one invoice can fall into two. */
  jahr?: Partial<Record<number, CategoryAmounts>>;
  /** The `lebenslang` limit scope: the person's whole invoice history. */
  lebenslang?: CategoryAmounts;
  /** Everything since the coverage start, the window of the Zahnstaffel's cumulative cap. */
  annual_staffel?: CategoryAmounts;
}

/** Inputs for {@link computeErstattung}. Mirrors `ErstattungInput` in architecture §8.4. */
export interface ErstattungInput {
  /** Checked invoice positions (from the GOÄ parser). */
  positions: ErstattungPosition[];
  /** The tariff rules of all the person's Tarifbausteine (`coverOf`). */
  benefits: IncludedBenefits;
  /** Invoice date — only the fallback for positions without a `treatmentDate`. */
  invoiceDate: DateInput;
  /** Start of the person's cover (`insured_persons.start_date`). */
  coverageStart: DateInput;
  /** Benefit areas of a Tarifbaustein added later: they are covered only from its own start. */
  laterStarts?: Cover['laterStarts'];
  /**
   * The patient's birth date, for age-bound `limits`: the age is taken at each
   * position's treatment date. When unknown, age-bound limits cannot be evaluated
   * and are skipped (a note records it); limits without age bounds always apply.
   */
  birthDate?: DateInput | null;
  /**
   * Volume the person's *other* invoices already used up, per category and per
   * window — a cap that spans invoices is otherwise measured against this one
   * alone (issue #370). Missing entries count as 0.
   */
  priorClaims?: PriorClaims;
}

/** Which rule, if any, bound a category's reimbursement (architecture §8.4). */
export type CappedBy = 'tier' | 'beihilfe' | 'limit' | 'annual_staffel' | 'waiting_period' | null;

/** Per-category reimbursement breakdown — sums to {@link ErstattungResult.eligibleAmount}. */
export interface ErstattungByCategory {
  category: BenefitCategory;
  /** Sum of the charged amounts of this category's positions. */
  chargedAmount: number;
  /** Reimbursable amount for this category in EUR. */
  eligibleAmount: number;
  /** Effective reimbursement rate (`eligibleAmount / chargedAmount × 100`). */
  appliedPct: number;
  /** The binding constraint, or `null` when nothing reduced the amount. */
  cappedBy: CappedBy;
  /** Human-readable explanation for the UI. */
  note?: string;
}

/** Per-position reimbursable amount, derived by proportional distribution within each category. */
export interface ErstattungByPosition {
  /** Index of the position in the input {@link ErstattungInput.positions} array. */
  index: number;
  /** Reimbursable amount for this position in EUR. */
  eligible_amount: number;
}

/** Output of {@link computeErstattung}. Mirrors `ErstattungResult` in architecture §8.4. */
export interface ErstattungResult {
  /** `R` — the total reimbursable amount in EUR. */
  eligibleAmount: number;
  byCategory: ErstattungByCategory[];
  /**
   * Per-position eligible amounts: the category amount distributed proportionally,
   * with each cap charged only to the positions it covers.
   * Positions blocked by a waiting period receive `eligible_amount = 0`, as do all
   * positions of a category the tariff does not cover.
   * Has the same length and order as {@link ErstattungInput.positions}.
   */
  byPosition: ErstattungByPosition[];
}

/**
 * Reimburse `amount` along an ascending threshold ladder: each tranche
 * `(lower, up_to]` at its `pct`, the open-ended final tier (`up_to: null`) for
 * everything above. The schema guarantees the ladder is well-formed.
 */
function applyTiers(amount: number, tiers: BenefitTier[]): number {
  let eligible = 0;
  let lower = 0;
  for (const tier of tiers) {
    if (amount <= lower) break;
    const upper = tier.up_to ?? Number.POSITIVE_INFINITY;
    const band = Math.min(amount, upper) - lower;
    eligible += band * (tier.pct / 100);
    lower = upper;
  }
  return eligible;
}

/** A `limits` scope as it reads mid-sentence in the per-category `note`. */
function scopeInNote(scope: BenefitLimit['scope']): string {
  const label = BENEFIT_LIMIT_SCOPE_LABELS[scope];
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** A position inside {@link computeCategory}, with the date its rules are measured at. */
interface CategoryPosition {
  chargedAmount: number;
  treatmentDate: Date;
}

/** Completed years at `at`; `undefined` for an unknown (or later) birth date. */
function ageAt(birthDate: DateInput | null | undefined, at: Date): number | undefined {
  if (!birthDate) return undefined;
  const age = differenceInYears(at, toCalendarDate(birthDate));
  return age >= 0 ? age : undefined;
}

/** Indices grouped by a numeric key, in ascending key order. */
function groupIndices(indices: number[], keyOf: (index: number) => number): [number, number[]][] {
  const groups = new Map<number, number[]>();
  for (const i of indices) {
    const key = keyOf(i);
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  }
  return [...groups].sort(([a], [b]) => a - b);
}

/** Whether an age-bound `limit` applies to the given patient age. */
function limitAppliesToAge(limit: BenefitLimit, patientAge: number | undefined): boolean {
  if (limit.age_min === undefined && limit.age_max === undefined) return true;
  if (patientAge === undefined) return false; // age-bound but no age known → skip
  if (limit.age_min !== undefined && patientAge < limit.age_min) return false;
  if (limit.age_max !== undefined && patientAge > limit.age_max) return false;
  return true;
}

/**
 * The cumulative cap that applies in `policyYear`: the highest staffel entry
 * whose `policy_year` the year has reached (entries are ascending). Below the
 * first entry the earliest (most restrictive) cap applies. `null` = unlimited.
 */
export function annualCap(staffel: AnnualStaffelEntry[], policyYear: number): number | null {
  let applicable = staffel[0];
  for (const entry of staffel) {
    if (policyYear >= entry.policy_year) applicable = entry;
  }
  return applicable ? applicable.cumulative_cap : null;
}

/**
 * Apply the full §8.4 pipeline to one category group. The waiting-period check
 * is handled per-position by {@link computeErstattung} before this is called.
 *
 * Tiers and Beihilfe work on the group's total; each cap then binds only the
 * positions it covers — by age, Leistungsjahr or policy year at their treatment
 * date — and reduces those proportionally. `shares` is what remains per position
 * (unrounded), i.e. the weights for distributing the amount in cents.
 */
function computeCategory(
  category: BenefitCategory,
  chargedAmount: number,
  positions: CategoryPosition[],
  benefit: IncludedBenefit | undefined,
  input: ErstattungInput,
): { result: ErstattungByCategory; shares: number[] } {
  const base = (eligible: number, cappedBy: CappedBy, note?: string): ErstattungByCategory => {
    const eligibleAmount = roundCents(Math.max(0, eligible));
    return {
      category,
      chargedAmount: roundCents(chargedAmount),
      eligibleAmount,
      appliedPct: chargedAmount > 0 ? roundCents((eligibleAmount / chargedAmount) * 100) : 0,
      cappedBy,
      // A zero result is the headline, not a detail: a partial reason such as
      // "gestaffelt nach Schwellenwerten" (from a 0 % tier) would read as a mere
      // reduction. Say plainly that nothing is reimbursable, keeping the specific
      // rule as the qualifier.
      note:
        eligibleAmount === 0 && chargedAmount > 0
          ? note
            ? `Nicht erstattungsfähig (${note}).`
            : 'Nicht erstattungsfähig.'
          : note,
    };
  };

  // No tariff rule for this category → not a covered benefit. This is how a benefit
  // area the tariff simply does not cover (e.g. `hilfsmittel`) yields 0 € and thus stays out of `R_Y`, the Selbstbehalt
  // and the Günstigerprüfung, while the invoice's cost is still recorded in full.
  if (!benefit) {
    return {
      result: base(0, null, `keine Tarifregel für „${BENEFIT_CATEGORY_LABELS[category]}"`),
      shares: positions.map(() => 0),
    };
  }

  // 1. Schwellen-Staffel (no tiers ⇒ 100 % base).
  let eligible = benefit.tiers ? applyTiers(chargedAmount, benefit.tiers) : chargedAmount;
  let cappedBy: CappedBy = benefit.tiers && eligible < chargedAmount ? 'tier' : null;
  const notes: string[] = [];
  if (cappedBy === 'tier') notes.push('gestaffelt nach Schwellenwerten');

  // 3. Beihilfe — tariff covers only the residual quota. As elsewhere, the last
  // binding rule wins: a later `limit`/`annual_staffel` cap overrides this.
  if (benefit.beihilfe_satz && benefit.beihilfe_satz > 0) {
    eligible *= (100 - benefit.beihilfe_satz) / 100;
    cappedBy = 'beihilfe';
    notes.push(`Beihilfe-Restquote ${100 - benefit.beihilfe_satz} %`);
  }

  const all = positions.map((_, i) => i);
  const shares = positions.map((p) =>
    chargedAmount > 0 ? (eligible * p.chargedAmount) / chargedAmount : 0,
  );
  const sumOf = (indices: number[]) => indices.reduce((sum, i) => sum + shares[i]!, 0);

  /** Cut the shares of `indices` down to `available`; `false` when they already fit. */
  const cap = (indices: number[], available: number, by: CappedBy): boolean => {
    const used = sumOf(indices);
    // Compare in cents: summed shares carry float noise that must not count as a cut.
    if (roundCents(used) <= available) return false;
    const factor = available / used;
    for (const i of indices) shares[i]! *= factor;
    eligible -= used - available;
    cappedBy = by;
    return true;
  };

  // 4. Summengrenzen.
  for (const limit of benefit.limits ?? []) {
    if (limit.max_amount === null) continue; // unlimited carve-out
    const ages = positions.map((p) => ageAt(input.birthDate, p.treatmentDate));
    const covered = all.filter((i) => limitAppliesToAge(limit, ages[i]));
    const ageBound = limit.age_min !== undefined || limit.age_max !== undefined;
    if (ageBound && ages.includes(undefined)) {
      notes.push('altersabhängige Grenze übersprungen (Alter unbekannt)');
    }

    // A `jahr` cap exists once per Leistungsjahr, the other scopes once per invoice.
    // behandlung = per case, so this invoice is the only claimant; jahr and lebenslang
    // are shared with the person's other invoices (issue #370).
    const perYear = limit.scope === 'jahr';
    const groups = groupIndices(covered, (i) =>
      perYear ? leistungsjahrOf(positions[i]!.treatmentDate) : 0,
    );
    for (const [year, indices] of groups) {
      const prior =
        (limit.scope === 'jahr'
          ? input.priorClaims?.jahr?.[year]?.[category]
          : limit.scope === 'lebenslang'
            ? input.priorClaims?.lebenslang?.[category]
            : 0) ?? 0;
      const available = roundCents(Math.max(0, limit.max_amount - prior));
      if (!cap(indices, available, 'limit')) continue;
      const scope = scopeInNote(limit.scope) + (perYear && groups.length > 1 ? ` ${year}` : '');
      notes.push(
        prior > 0
          ? `gedeckelt auf ${available} € (${limit.max_amount} € ${scope}, davon ${roundCents(prior)} € bereits verbraucht)`
          : `gedeckelt auf ${available} € (${scope})`,
      );
    }
  }

  // 5. Aufbaujahres-Staffel. Policy years run from the coverage anniversary, not the
  // calendar year, so count completed anniversary years (differenceInYears), not year
  // boundaries crossed (differenceInCalendarYears, which would jump on every 1 January).
  if (benefit.annual_staffel?.length) {
    const start = startOf(category, input);
    // The cap is cumulative: what this invoice claims in an earlier policy year is used up too.
    let used = input.priorClaims?.annual_staffel?.[category] ?? 0;
    for (const [policyYear, indices] of groupIndices(
      all,
      (i) => differenceInYears(positions[i]!.treatmentDate, start) + 1,
    )) {
      const cumulative = annualCap(benefit.annual_staffel, policyYear);
      if (
        cumulative !== null &&
        cap(indices, roundCents(Math.max(0, cumulative - used)), 'annual_staffel')
      ) {
        notes.push(
          `Aufbaujahr ${policyYear}: kumuliertes Limit ${cumulative} €` +
            (used > 0 ? `, davon ${roundCents(used)} € bereits verbraucht` : ''),
        );
      }
      used += sumOf(indices);
    }
  }

  return {
    result: base(eligible, cappedBy, notes.length ? notes.join('; ') : undefined),
    shares,
  };
}

/**
 * Compute the reimbursable amount `R` from the person's `included_benefits` and the
 * checked invoice positions (architecture §8.4). Positions are grouped by
 * {@link BenefitCategory}; each group runs the five-step pipeline.
 *
 * Every date-bound rule is measured at the position's `treatmentDate` (or the
 * fallback `invoiceDate`), never at the invoice date itself. Positions within
 * a waiting period are excluded from their category group before the tier/limit
 * calculation, then receive `eligible_amount = 0` in the `byPosition` result.
 *
 * The returned `eligibleAmount` is the input to the Günstigerprüfung.
 */
export function computeErstattung(input: ErstattungInput): ErstattungResult {
  type PositionEntry = CategoryPosition & { idx: number; waitingBlocked: boolean };
  const benefitMap = new Map(input.benefits.benefits.map((b) => [b.category, b]));

  const byPosition: ErstattungByPosition[] = input.positions.map((_, i) => ({
    index: i,
    eligible_amount: 0,
  }));

  // Per-position waiting-period check using individual treatment dates.
  const categoryGroups = new Map<BenefitCategory, PositionEntry[]>();
  for (let idx = 0; idx < input.positions.length; idx++) {
    const pos = input.positions[idx]!;
    const benefit = benefitMap.get(pos.category);
    const treatmentDate = toCalendarDate(pos.treatmentDate ?? input.invoiceDate);
    const waiting = benefit?.waiting_period_months ?? 0;
    const waitingBlocked =
      (waiting > 0 || input.laterStarts?.[pos.category] !== undefined) &&
      isBefore(treatmentDate, addMonths(startOf(pos.category, input), waiting));
    const group = categoryGroups.get(pos.category) ?? [];
    group.push({ idx, chargedAmount: pos.chargedAmount, treatmentDate, waitingBlocked });
    categoryGroups.set(pos.category, group);
  }

  const byCategory: ErstattungByCategory[] = [];

  for (const [category, group] of categoryGroups) {
    const benefit = benefitMap.get(category);
    const eligibleGroup = group.filter((e) => !e.waitingBlocked);
    const totalCharged = roundCents(group.reduce((s, e) => s + e.chargedAmount, 0));
    const eligibleCharged = roundCents(eligibleGroup.reduce((s, e) => s + e.chargedAmount, 0));

    if (eligibleGroup.length === 0) {
      // Entire category blocked by waiting period.
      byCategory.push({
        category,
        chargedAmount: totalCharged,
        eligibleAmount: 0,
        appliedPct: 0,
        cappedBy: 'waiting_period',
        note: benefit?.waiting_period_months
          ? `Nicht erstattungsfähig (innerhalb der Wartezeit von ${benefit.waiting_period_months} Monaten).`
          : 'Nicht erstattungsfähig (vor Beginn des Bausteins).',
      });
    } else {
      // Run the pipeline on non-blocked positions (waiting period already handled).
      const { result: catResult, shares } = computeCategory(
        category,
        eligibleCharged,
        eligibleGroup,
        benefit,
        input,
      );
      byCategory.push({ ...catResult, chargedAmount: totalCharged });

      // Distribute the eligible amount over the non-blocked positions. The cent
      // residual is corrected so Σ positions === the category amount shown in the UI.
      if (eligibleCharged > 0 && catResult.eligibleAmount > 0) {
        const parts = distributeCentsProportionally(catResult.eligibleAmount, shares);
        eligibleGroup.forEach((entry, i) => {
          byPosition[entry.idx]!.eligible_amount = parts[i]!;
        });
      }
    }
  }

  const eligibleAmount = roundCents(byCategory.reduce((sum, c) => sum + c.eligibleAmount, 0));
  return { eligibleAmount, byCategory, byPosition };
}

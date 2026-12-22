// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Erstattungs-Engine — turns the tariff-specific `included_benefits` of an
 * insured person plus the checked invoice positions into the concrete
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
 * `hilfsmittel` in a tariff without a Hilfsmittel-Baustein) stays out of `R_Y`, the
 * Selbstbehalt and the Günstigerprüfung while its cost is still recorded in full.
 *
 *  1. **Wartezeit** — invoice before `coverageStart + waiting_period_months` ⇒
 *     nothing reimbursable (`cappedBy: 'waiting_period'`).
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
  roundCents,
  toCalendarDate,
  type AnnualStaffelEntry,
  type BenefitCategory,
  type BenefitLimit,
  type BenefitTier,
  type DateInput,
  type IncludedBenefit,
  type IncludedBenefits,
} from '@selbstbehalt/shared';
import { distributeCentsProportionally } from './proportional-cents';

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
   * Leistungsdatum (ISO YYYY-MM-DD) for this position. When set, it is used
   * for the waiting-period check in place of `ErstattungInput.invoiceDate`,
   * enabling correct per-position treatment across different Leistungsjahre
   * (§7.1, Issue #139).
   */
  treatmentDate?: DateInput;
}

/**
 * The window a cap is measured over — the counterpart of a `limits` scope that
 * reaches beyond a single invoice, plus the Aufbaujahres-Staffel:
 *
 * - `jahr` — the invoice's Leistungsjahr (the `jahr` limit scope),
 * - `lebenslang` — the person's whole invoice history (the `lebenslang` scope),
 * - `annual_staffel` — everything since the coverage start, the window the
 *   Zahnstaffel's cumulative cap runs over.
 *
 * `behandlung`-scoped limits need no window: they only ever see this invoice.
 */
export type PriorClaimWindow = 'jahr' | 'lebenslang' | 'annual_staffel';

/**
 * Already-used volume in EUR per {@link PriorClaimWindow} and category, aggregated
 * from the insured person's other invoices (`utils/prior-claims.ts`). A missing
 * window or category counts as 0.
 */
export type PriorClaims = Partial<
  Record<PriorClaimWindow, Partial<Record<BenefitCategory, number>>>
>;

/** Inputs for {@link computeErstattung}. Mirrors `ErstattungInput` in architecture §8.4. */
export interface ErstattungInput {
  /** Checked invoice positions (from the GOÄ parser). */
  positions: ErstattungPosition[];
  /** The insured person's tariff rules (`insured_persons.included_benefits`). */
  benefits: IncludedBenefits;
  /** Invoice date — drives the waiting-period and policy-year checks. */
  invoiceDate: DateInput;
  /** Start of the person's cover (`insured_persons.start_date`). */
  coverageStart: DateInput;
  /**
   * Patient age in years at the invoice date, for age-bound `limits`. When
   * absent, age-bound limits cannot be evaluated and are skipped (a note records
   * it); limits without age bounds always apply.
   */
  patientAge?: number;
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
   * Per-position eligible amounts, proportionally distributed from `byCategory`.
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
function annualCap(staffel: AnnualStaffelEntry[], policyYear: number): number | null {
  let applicable = staffel[0];
  for (const entry of staffel) {
    if (policyYear >= entry.policy_year) applicable = entry;
  }
  return applicable ? applicable.cumulative_cap : null;
}

/**
 * Apply the full §8.4 pipeline to one category group. The waiting-period check
 * is handled per-position by {@link computeErstattung} before this is called.
 */
function computeCategory(
  category: BenefitCategory,
  chargedAmount: number,
  benefit: IncludedBenefit | undefined,
  input: ErstattungInput,
): ErstattungByCategory {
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
  // area the tariff simply does not cover (e.g. `hilfsmittel` in a tariff without a
  // Hilfsmittel-Baustein) yields 0 € and thus stays out of `R_Y`, the Selbstbehalt
  // and the Günstigerprüfung, while the invoice's cost is still recorded in full.
  if (!benefit) {
    return base(0, null, `keine Tarifregel für „${BENEFIT_CATEGORY_LABELS[category]}"`);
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

  // 4. Summengrenzen.
  if (benefit.limits) {
    for (const limit of benefit.limits) {
      if (limit.max_amount === null) continue; // unlimited carve-out
      if (!limitAppliesToAge(limit, input.patientAge)) {
        const ageBound = limit.age_min !== undefined || limit.age_max !== undefined;
        if (ageBound && input.patientAge === undefined) {
          notes.push('altersabhängige Grenze übersprungen (Alter unbekannt)');
        }
        continue;
      }
      // behandlung = per case, so this invoice is the only claimant. The jahr and
      // lebenslang caps are shared with the person's other invoices: subtract what
      // those already used up in the matching window (issue #370).
      const prior =
        limit.scope === 'behandlung' ? 0 : (input.priorClaims?.[limit.scope]?.[category] ?? 0);
      const available = limit.max_amount - prior;
      if (eligible > available) {
        eligible = available;
        cappedBy = 'limit';
        notes.push(
          prior > 0
            ? `gedeckelt auf ${roundCents(available)} € (${limit.max_amount} € ${scopeInNote(limit.scope)}, davon ${roundCents(prior)} € bereits verbraucht)`
            : `gedeckelt auf ${available} € (${scopeInNote(limit.scope)})`,
        );
      }
    }
  }

  // 5. Aufbaujahres-Staffel.
  if (benefit.annual_staffel && benefit.annual_staffel.length) {
    // Policy years run from the coverage anniversary, not the calendar year, so
    // count completed anniversary years (differenceInYears), not year boundaries
    // crossed (differenceInCalendarYears, which would jump on every 1 January).
    const policyYear =
      differenceInYears(toCalendarDate(input.invoiceDate), toCalendarDate(input.coverageStart)) + 1;
    const cap = annualCap(benefit.annual_staffel, policyYear);
    if (cap !== null) {
      const prior = input.priorClaims?.annual_staffel?.[category] ?? 0;
      const available = cap - prior;
      if (eligible > available) {
        eligible = available;
        cappedBy = 'annual_staffel';
        notes.push(
          prior > 0
            ? `Aufbaujahr ${policyYear}: kumuliertes Limit ${cap} €, davon ${roundCents(prior)} € bereits verbraucht`
            : `Aufbaujahr ${policyYear}: kumuliertes Limit ${cap} €`,
        );
      }
    }
  }

  return base(eligible, cappedBy, notes.length ? notes.join('; ') : undefined);
}

/**
 * Compute the reimbursable amount `R` from a tariff's `included_benefits` and the
 * checked invoice positions (architecture §8.4). Positions are grouped by
 * {@link BenefitCategory}; each group runs the five-step pipeline.
 *
 * Per-position waiting-period check: each position's `treatmentDate` (or the
 * fallback `invoiceDate`) is tested against the coverage start. Positions within
 * a waiting period are excluded from their category group before the tier/limit
 * calculation, then receive `eligible_amount = 0` in the `byPosition` result.
 *
 * The returned `eligibleAmount` is the input to the Günstigerprüfung.
 */
export function computeErstattung(input: ErstattungInput): ErstattungResult {
  type PositionEntry = { idx: number; chargedAmount: number; waitingBlocked: boolean };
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
    const checkDate = pos.treatmentDate ?? input.invoiceDate;
    const waiting = benefit?.waiting_period_months ?? 0;
    let waitingBlocked = false;
    if (waiting > 0) {
      const waitingEnds = addMonths(toCalendarDate(input.coverageStart), waiting);
      waitingBlocked = isBefore(toCalendarDate(checkDate), waitingEnds);
    }
    const group = categoryGroups.get(pos.category) ?? [];
    group.push({ idx, chargedAmount: pos.chargedAmount, waitingBlocked });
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
        note: `Nicht erstattungsfähig (innerhalb der Wartezeit von ${benefit?.waiting_period_months ?? 0} Monaten).`,
      });
    } else {
      // Run the pipeline on non-blocked positions (waiting period already handled).
      const catResult = computeCategory(category, eligibleCharged, benefit, input);
      byCategory.push({ ...catResult, chargedAmount: totalCharged });

      // Distribute eligible amount proportionally to non-blocked positions. The cent
      // residual is corrected so Σ positions === the category amount shown in the UI.
      if (eligibleCharged > 0 && catResult.eligibleAmount > 0) {
        const parts = distributeCentsProportionally(
          catResult.eligibleAmount,
          eligibleGroup.map((entry) => entry.chargedAmount),
        );
        eligibleGroup.forEach((entry, i) => {
          byPosition[entry.idx]!.eligible_amount = parts[i]!;
        });
      }
    }
  }

  const eligibleAmount = roundCents(byCategory.reduce((sum, c) => sum + c.eligibleAmount, 0));
  return { eligibleAmount, byCategory, byPosition };
}

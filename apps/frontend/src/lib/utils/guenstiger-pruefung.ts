// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Günstigerprüfung — the decision engine that answers the question at the heart
 * of the app: **should a doctor's bill be submitted to the insurer, or self-paid
 * to preserve the premium-refund (Beitragsrückerstattung, BRE) streak?**
 *
 * One of the two domain-critical algorithms (see docs/architecture.md §8.4/§8.5, CLAUDE.md).
 * Engine redesign (issue #140): the decision now falls **per versicherter Person
 * × Leistungsjahr** instead of per invoice. The Selbstbehalt (deductible) is
 * an annual figure of each Tarifbaustein, applied once to the year's eligible amount
 * that falls into it ({@link settleYear}); the BRE loss
 * is discounted to the payout date of the **service year** (July of Y+1 by
 * default), not to the current calendar year-end.
 *
 * Pure and deterministic — no hidden `Date.now()`; `asOf` and every other
 * parameter are injectable for fully reproducible results in tests.
 *
 * ## Decision rule (architecture §8.5.3)
 *
 * ```
 *   max(0, R_Y − S)  >  NPV(ΔBRE)
 * ```
 *
 * No tax benefit (§33 EStG) is netted in here — intentionally out of scope,
 * see architecture §8.5.4 ("Steuervorteil — bewusst nicht berücksichtigt").
 *
 * ## When the BRE streak actually breaks (architecture §8.5.1, point 2)
 *
 * Submitting an invoice does **not** break the premium-refund streak on its own.
 * The streak breaks only once the **cumulative reimbursement for the year exceeds
 * the Selbstbehalt** — i.e. once the insurer actually pays out above the deductible.
 * Below the deductible every euro is absorbed by the Selbstbehalt, the insurer
 * pays nothing, the year stays leistungsfrei and the BRE is preserved. So:
 *
 * - `refundAfterDeductible = max(0, R_Y − S) = 0` (year is **under** the
 *   deductible) ⇒ submitting is inconsequential, NPV(ΔBRE) = 0. The decision
 *   only becomes relevant for the invoice that pushes the year **over** S.
 * - `alreadyBroken`: the streak is already, irrevocably gone only when the
 *   **already-recognised** amounts (`alreadyReimbursed` = Σ `refund_amount`
 *   over `erstattet` positions in Y) exceed S. Then NPV(ΔBRE) = 0 — always submit.
 *   A single small refund that stays under S does **not** break the streak.
 *
 * ## NPV formula — full multi-year sum (issues #140 + #141)
 *
 * ```
 *   NPV(ΔBRE) = Σ_{j=0}^{nMax−1} [B(min(s+1+j,nMax)) − B(min(j,nMax))] · p^j / (1+i/12)^τ_j
 * ```
 *
 * - j=0: the guaranteed immediate BRE step (p^0 = 1).
 * - j≥1: recovery transient, dampened by `p^j` (probability of staying claim-free).
 * - Loop stops early once the gap B(s+1+j,nMax)−B(j,nMax) reaches 0 (both paths at nMax).
 * - τ_j = months from `asOf` to July of Y+1+j, floor at 0.
 */

import {
  componentFor,
  formatEur,
  getCurrentStreakYears,
  leistungsjahrOf,
  projectedBREForStreak,
  roundCents,
  toCalendarDate,
  type BenefitCategory,
  type BREStructure,
  type DateInput,
  type InvoiceStatus,
  type TariffComponent,
} from '@selbstbehalt/shared';

/** Default annual discount rate for the NPV of the forfeited BRE (architecture §8.5.2). */
export const DEFAULT_DISCOUNT_RATE = 0.03;
/** Default probability of remaining claim-free in a future year (architecture §8.5.2). */
export const DEFAULT_CLAIM_FREE_PROBABILITY = 0.7;
/** Default BRE payout month — July (architecture §8.5.4). Configurable per contract in a future issue. */
export const DEFAULT_PAYOUT_MONTH = 7;

// ---------------------------------------------------------------------------
// Aggregation helper
// ---------------------------------------------------------------------------

/** Minimal invoice shape needed by {@link aggregateByYear}. */
export interface GCP_InvoiceData {
  /** Derived lifecycle state; only the review and submission tracks matter here. */
  status: Pick<InvoiceStatus, 'review' | 'submission'>;
  positions: Array<{
    treatment_date: string;
    benefit_category?: BenefitCategory | null;
    eligible_amount?: number | null;
    refund_amount?: number | null;
  }>;
}

/** What the engine reads of a Tarifbaustein. */
export type GCP_Component = Pick<
  TariffComponent,
  'self_retention' | 'bre_relevant' | 'included_benefits'
>;

/** One Tarifbaustein in one Leistungsjahr. */
export interface GCP_ComponentYear {
  /** Its annual deductible in EUR (`tariff_components.self_retention`). */
  selfRetention: number;
  /**
   * Whether it counts for the BRE (`tariff_components.bre_relevant`). One that does not
   * neither raises the refund nor ends the streak when it pays out.
   */
  breRelevant: boolean;
  /**
   * Relevant amount (architecture §8.5.1): recognised amount for reimbursed
   * (`submission = erstattet`) invoices, `eligible_amount` estimate otherwise.
   */
  R_Y: number;
  /**
   * Amounts already recognised, before the deductible — Σ `refund_amount` over
   * `erstattet` positions. The streak is gone only once they exceed the deductible.
   */
  alreadyReimbursed: number;
}

/** Aggregated treatment-year data for one person, produced by {@link aggregateByYear}. */
export interface GCP_YearAggregate {
  /** Service year (Leistungsjahr Y). */
  year: number;
  /** In the order of the person's components, the main one first. */
  components: GCP_ComponentYear[];
}

/** A Leistungsjahr without any invoice: a real zero for every component. */
export function emptyYear(components: readonly GCP_Component[]): GCP_ComponentYear[] {
  return components.map((component) => ({
    selfRetention: component.self_retention,
    breRelevant: component.bre_relevant,
    R_Y: 0,
    alreadyReimbursed: 0,
  }));
}

/**
 * Aggregate invoice positions by service year (Leistungsjahr = `treatment_date` year) and
 * the person's Tarifbaustein that covers them (`componentFor`).
 *
 * Rules (architecture §8.5.1):
 * - Skips unreviewed invoices (`review = neu`).
 * - Reimbursed invoices (`submission = erstattet`) contribute `refund_amount` per
 *   position (recognised by the insurer); all other reviewed invoices contribute
 *   `eligible_amount` (estimate). The payment track is irrelevant here.
 */
export function aggregateByYear(
  invoices: readonly GCP_InvoiceData[],
  components: readonly GCP_Component[],
): GCP_YearAggregate[] {
  const byYear = new Map<number, GCP_ComponentYear[]>();

  for (const invoice of invoices) {
    if (invoice.status.review === 'neu') continue;
    const reimbursed = invoice.status.submission === 'erstattet';

    for (const position of invoice.positions) {
      const year = leistungsjahrOf(position.treatment_date);
      const parts = byYear.get(year) ?? emptyYear(components);
      byYear.set(year, parts);

      const component = componentFor(components, position.benefit_category);
      const part = component && parts[components.indexOf(component)];
      if (!part) continue;
      const amount = (reimbursed ? position.refund_amount : position.eligible_amount) ?? 0;
      part.R_Y = roundCents(part.R_Y + amount);
      if (reimbursed) part.alreadyReimbursed = roundCents(part.alreadyReimbursed + amount);
    }
  }

  return Array.from(byYear, ([year, parts]) => ({ year, components: parts }));
}

/** A Leistungsjahr after every component's deductible has been taken off. */
export interface GCP_Settlement {
  /** R_Y over all components in EUR. */
  relevantAmount: number;
  /** Already recognised over all components in EUR, before the deductibles. */
  alreadyReimbursed: number;
  /** Σ max(0, R − S) over the components in EUR. */
  refundAfterDeductible: number;
  /**
   * The deductible S the year is measured against in EUR. For a person with one component
   * that is its own. With several, the ones without costs play no part: S is what the
   * year's amounts are credited against, plus {@link openDeductible} while nothing is paid
   * out. So `refundAfterDeductible = max(0, relevantAmount − selbstbehalt)` always holds.
   */
  selbstbehalt: number;
  /** What is left of the main component's deductible, where further costs are expected. */
  openDeductible: number;
  /** Whether a payout ends the BRE streak: a component that counts for it pays out. */
  breaksStreak: boolean;
  /** Whether the recognised amounts alone already did so, irrevocably. */
  alreadyBroken: boolean;
}

/** Settle a Leistungsjahr component by component (architecture §8.5.1). */
export function settleYear(components: readonly GCP_ComponentYear[]): GCP_Settlement {
  const sum = (of: (part: GCP_ComponentYear) => number) =>
    roundCents(components.reduce((total, part) => total + of(part), 0));
  const main = components[0];
  const refundAfterDeductible = sum((c) => Math.max(0, c.R_Y - c.selfRetention));
  const credited = sum((c) => Math.min(c.R_Y, c.selfRetention));
  const openDeductible = main ? roundCents(Math.max(0, main.selfRetention - main.R_Y)) : 0;
  return {
    relevantAmount: sum((c) => c.R_Y),
    alreadyReimbursed: sum((c) => c.alreadyReimbursed),
    refundAfterDeductible,
    selbstbehalt: refundAfterDeductible > 0 ? credited : roundCents(credited + openDeductible),
    openDeductible,
    breaksStreak: components.some((c) => c.breRelevant && c.R_Y > c.selfRetention),
    alreadyBroken: components.some((c) => c.breRelevant && c.alreadyReimbursed > c.selfRetention),
  };
}

// ---------------------------------------------------------------------------
// Engine types
// ---------------------------------------------------------------------------

/** One term of the NPV(ΔBRE) sum, for UI transparency (architecture §8.5.6). */
export interface GCP_LadderTerm {
  /** Term index: 0 = immediate BRE for year Y; ≥1 = recovery transient (issue #141). */
  j: number;
  /** Undiscounted gap B(min(s+1+j, nMax)) − B(min(j, nMax)), in EUR. */
  gross: number;
  /** Probability weight p^j (= 1 for j=0). */
  probability: number;
  /** Months from `asOf` to the BRE payout of year Y+j, floor at 0. */
  monthsToPayout: number;
  /** Weighted, discounted contribution to NPV(ΔBRE), in EUR. */
  discounted: number;
}

/** Result of {@link calculateGCP}. Mirrors `GCP_Result` in architecture §8.5.6. */
export interface GCP_Result {
  /** `'einreichen'` (submit) or `'selbst_zahlen'` (self-pay). */
  recommendation: 'einreichen' | 'selbst_zahlen';
  /** Net advantage of submitting, in EUR. Positive ⇒ submit; `≤ 0` ⇒ self-pay. */
  netBenefitOfSubmitting: number;
  /** Every figure feeding the decision, so the recommendation is fully traceable. */
  breakdown: {
    /** Service year. */
    year: number;
    /** Relevant amount R_Y for the year in EUR (aggregated over all its invoices). */
    relevantAmount: number;
    /** Annual deductible S in EUR ({@link GCP_Settlement.selbstbehalt}). */
    selbstbehalt: number;
    /** max(0, R_Y − S) in EUR, component by component. */
    refundAfterDeductible: number;
    /** Completed claim-free years s before year Y. */
    currentStreakYears: number;
    /** Amounts already recognised for Y in EUR, before the deductible (Σ `refund_amount`). */
    alreadyReimbursed: number;
    /**
     * Whether the BRE streak for year Y is already, irrevocably gone — i.e. the
     * recognised amounts of a component exceed its deductible.
     */
    alreadyBroken: boolean;
    /**
     * Present value of the forfeited BRE stream in EUR — the cost that submitting
     * would incur. Zero when the year stays under the deductible (submitting is
     * inconsequential) or when the streak is already broken.
     */
    lostBREValue_NPV: number;
    /**
     * Per-term breakdown of the NPV sum (for UI transparency). Empty when the year
     * is under the deductible or the streak is already broken.
     */
    ladderTerms: GCP_LadderTerm[];
    /** Annual discount rate applied. */
    discountRate: number;
    /** Claim-free probability p stored for j≥1 terms (issue #141). */
    claimFreeProbability: number;
  };
  /** German plain-text rationale for the recommendation. */
  explanation: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * BRE amount B(k) at exactly k completed claim-free years.
 * Returns 0 for k ≤ 0 (design definition: B(0) = 0).
 */
function breAtStreak(breStructure: BREStructure, monthlyPremium: number, k: number): number {
  if (k <= 0) return 0;
  return projectedBREForStreak(breStructure, monthlyPremium, k);
}

/** Highest `claim_free_years` threshold in the ladder (n_max). */
function maxStreakLevel(breStructure: BREStructure): number {
  return Math.max(...breStructure.levels.map((l) => l.claim_free_years));
}

/**
 * Whole months from `asOf` to the BRE payout date for year Y+j
 * (= payoutMonth of Y+1+j), floor at 0.
 * A past payout date returns 0 (no discounting — loss is already realised).
 */
function monthsToPayout(year: number, j: number, payoutMonth: number, asOf: DateInput): number {
  const asOfDate = toCalendarDate(asOf);
  const payoutYear = year + 1 + j;
  const months =
    (payoutYear - asOfDate.getFullYear()) * 12 + (payoutMonth - 1 - asOfDate.getMonth());
  return Math.max(0, months);
}

function buildExplanation(
  recommendation: GCP_Result['recommendation'],
  netBenefit: number,
  breakdown: GCP_Result['breakdown'],
): string {
  const { year, relevantAmount, selbstbehalt, refundAfterDeductible, alreadyBroken } = breakdown;

  // 1. Streak already broken: recognised amounts already exceed the deductible.
  if (alreadyBroken) {
    return (
      `Für Leistungsjahr ${year} sind bereits ${formatEur(breakdown.alreadyReimbursed)} ` +
      `anerkannt und der Selbstbehalt ist überschritten — die BRE-Staffel für ${year} ist ` +
      `damit bereits gebrochen. ` +
      `Weitere Rechnungen dieses Jahres kosten keine zusätzliche BRE; Einreichen empfohlen.`
    );
  }

  // 2. Under the deductible: submitting neither triggers a payout nor breaks the
  //    streak, so no BRE is at stake. The decision only matters once the year's
  //    reimbursable sum exceeds the Selbstbehalt.
  if (refundAfterDeductible === 0) {
    return (
      `Die erstattungsfähige Jahressumme für ${year} (${formatEur(relevantAmount)}) liegt noch ` +
      `unter dem Selbstbehalt (${formatEur(selbstbehalt)}). Einreichen bricht die BRE-Staffel ` +
      `nicht und bringt keine Erstattung — die Entscheidung wird erst relevant, sobald die ` +
      `Jahressumme den Selbstbehalt übersteigt.`
    );
  }

  // 3. Over the deductible: a genuine trade-off between the net refund and the
  //    BRE that submitting would forfeit.
  const refund = formatEur(refundAfterDeductible);
  const advantage = formatEur(Math.abs(netBenefit));
  const cost = formatEur(breakdown.lostBREValue_NPV);
  const recoveryTerms = breakdown.ladderTerms.filter((t) => t.j > 0);
  const recoveryHint =
    recoveryTerms.length > 0
      ? ` inkl. Wiederaufstieg über ${recoveryTerms.length} Jahr${recoveryTerms.length === 1 ? '' : 'e'}`
      : '';

  if (netBenefit === 0) {
    return (
      `Beide Optionen sind für Leistungsjahr ${year} mit ${refund} Nettoerstattung ` +
      `gegenüber ${cost} entgehendem BRE-Vorteil${recoveryHint} etwa gleichwertig. Im Zweifel selbst ` +
      `zahlen, um die BRE-Staffel zu erhalten.`
    );
  }
  if (recommendation === 'einreichen') {
    return (
      `Einreichen lohnt sich für Leistungsjahr ${year}: Die Jahressumme übersteigt den ` +
      `Selbstbehalt, die Nettoerstattung von ${refund} übersteigt den entgehenden ` +
      `BRE-Vorteil${recoveryHint} (${cost}) um ${advantage}.`
    );
  }
  return (
    `Selbst zahlen lohnt sich für Leistungsjahr ${year}: Die Jahressumme übersteigt zwar den ` +
    `Selbstbehalt, doch der entgehende BRE-Vorteil${recoveryHint} (${cost}) übersteigt die ` +
    `Nettoerstattung von ${refund} um ${advantage} — selbst zahlen erhält die Staffel.`
  );
}

// ---------------------------------------------------------------------------
// BRE ladder NPV
// ---------------------------------------------------------------------------

/** Inputs for {@link calculateBRELadderNPV}. */
export interface GCP_LadderNPVInput {
  /** Service year (Leistungsjahr Y) the forfeited BRE stream is discounted to. */
  year: number;
  /** The insured person's BRE ladder (`insured_persons.bre_structure`). */
  breStructure: BREStructure;
  /**
   * Monthly premium in EUR that the refund for a year is calculated from
   * (`brePremiumOfYear`): each year of the ladder is paid at its own premium.
   */
  premiumOf: (year: number) => number;
  /** Annual discount rate i. Defaults to {@link DEFAULT_DISCOUNT_RATE}. */
  discountRate?: number;
  /** Probability p of remaining claim-free in a future year. Defaults to {@link DEFAULT_CLAIM_FREE_PROBABILITY}. */
  claimFreeProbability?: number;
  /** BRE payout month (1–12). Defaults to {@link DEFAULT_PAYOUT_MONTH} (July). */
  payoutMonth?: number;
  /**
   * Reference day for streak calculation and discounting. Defaults to today;
   * inject an explicit value in tests for deterministic results.
   */
  asOf?: DateInput;
}

/** Inputs for {@link calculateGCP}. Mirrors `GCP_YearInput` in architecture §8.5.6. */
export interface GCP_YearInput extends GCP_LadderNPVInput {
  /** What each Tarifbaustein contributes to year Y (from {@link aggregateByYear}). */
  components: readonly GCP_ComponentYear[];
}

/** Parameter ranges both engines require. */
function assertEngineParams(
  discountRate: number,
  claimFreeProbability: number,
  payoutMonth: number,
): void {
  if (!(discountRate > -1)) {
    throw new RangeError(`Diskontrate muss größer als -1 sein, war ${discountRate}`);
  }
  if (!(claimFreeProbability >= 0 && claimFreeProbability <= 1)) {
    throw new RangeError(
      `Leistungsfreiwahrscheinlichkeit muss zwischen 0 und 1 liegen, war ${claimFreeProbability}`,
    );
  }
  if (!(payoutMonth >= 1 && payoutMonth <= 12)) {
    throw new RangeError(`Auszahlungsmonat muss zwischen 1 und 12 liegen, war ${payoutMonth}`);
  }
}

/**
 * Present value of the BRE stream forfeited by breaking the streak in year Y —
 * the full multi-year NPV(ΔBRE) sum (architecture §8.5.4, issues #140 + #141):
 *
 *   NPV(ΔBRE) = Σ_{j=0}^{nMax−1} [B(min(s+1+j,nMax)) − B(min(j,nMax))] · p^j / (1+i/12)^τ_j
 *
 * This is the **potential** loss: it does **not** gate on whether the year's
 * reimbursable sum actually crosses the Selbstbehalt. {@link calculateGCP} charges
 * it only when submitting would truly break the streak (`R_Y > S` and not already
 * broken); the Selbstbehalt radar (issue #234) calls it directly to place the
 * `S + NPV` submit threshold even while the year is still under S. Both share this
 * one implementation of the ladder math (no double computation).
 *
 * @throws RangeError if `discountRate ≤ −1`, `claimFreeProbability` outside [0, 1],
 *   or `payoutMonth` outside [1, 12].
 */
export function calculateBRELadderNPV(input: GCP_LadderNPVInput): {
  npv: number;
  ladderTerms: GCP_LadderTerm[];
} {
  const {
    year,
    breStructure,
    premiumOf,
    discountRate = DEFAULT_DISCOUNT_RATE,
    claimFreeProbability = DEFAULT_CLAIM_FREE_PROBABILITY,
    payoutMonth = DEFAULT_PAYOUT_MONTH,
    asOf = new Date(),
  } = input;

  assertEngineParams(discountRate, claimFreeProbability, payoutMonth);

  const currentStreakYears = getCurrentStreakYears(breStructure, asOf);
  const nMax = maxStreakLevel(breStructure);

  const ladderTerms: GCP_LadderTerm[] = [];
  for (let j = 0; j < nMax; j++) {
    const premium = premiumOf(year + j);
    const gross = roundCents(
      breAtStreak(breStructure, premium, Math.min(currentStreakYears + 1 + j, nMax)) -
        breAtStreak(breStructure, premium, Math.min(j, nMax)),
    );
    if (gross === 0) break; // both paths have reached nMax — no further gain
    const probability = roundCents(Math.pow(claimFreeProbability, j));
    const tau = monthsToPayout(year, j, payoutMonth, asOf);
    const discounted = roundCents((gross * probability) / Math.pow(1 + discountRate / 12, tau));
    ladderTerms.push({ j, gross, probability, monthsToPayout: tau, discounted });
  }
  const npv = roundCents(ladderTerms.reduce((sum, term) => sum + term.discounted, 0));

  return { npv, ladderTerms };
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

/**
 * Run the Günstigerprüfung for one versicherter Person × Leistungsjahr.
 *
 * The BRE loss (NPV) is charged only when submitting would actually break the
 * streak: the year's reimbursable sum must cross the Selbstbehalt (`R_Y > S`) and
 * the streak must not already be broken by recognised amounts. Below the
 * deductible submitting is inconsequential, so NPV(ΔBRE) = 0 (architecture §8.5.1).
 *
 * When a loss is at stake, it is the full multi-year NPV(ΔBRE) sum
 * (architecture §8.5.4, issues #140 + #141):
 *   NPV(ΔBRE) = Σ_{j=0}^{nMax−1} [B(min(s+1+j,nMax)) − B(min(j,nMax))] · p^j / (1+i/12)^τ_j
 *
 * @throws RangeError if `discountRate ≤ −1`, `claimFreeProbability` outside [0, 1],
 *   or `payoutMonth` outside [1, 12].
 */
export function calculateGCP(input: GCP_YearInput): GCP_Result {
  const {
    year,
    components,
    breStructure,
    premiumOf,
    discountRate = DEFAULT_DISCOUNT_RATE,
    claimFreeProbability = DEFAULT_CLAIM_FREE_PROBABILITY,
    payoutMonth = DEFAULT_PAYOUT_MONTH,
    asOf = new Date(),
  } = input;

  assertEngineParams(discountRate, claimFreeProbability, payoutMonth);

  const settled = settleYear(components);
  const { refundAfterDeductible, breaksStreak, alreadyBroken } = settled;
  const currentStreakYears = getCurrentStreakYears(breStructure, asOf);

  let ladderTerms: GCP_LadderTerm[] = [];
  let lostBREValue_NPV = 0;

  if (breaksStreak && !alreadyBroken) {
    // Only here is a BRE loss actually at stake: submitting would cross the
    // deductible and break an intact streak. Delegate to the shared ladder-NPV
    // helper so the verdict and the Selbstbehalt radar (issue #234) share one
    // implementation of the multi-year sum (architecture §8.5.4, issues #140 + #141).
    const ladder = calculateBRELadderNPV({
      year,
      breStructure,
      premiumOf,
      discountRate,
      claimFreeProbability,
      payoutMonth,
      asOf,
    });
    lostBREValue_NPV = ladder.npv;
    ladderTerms = ladder.ladderTerms;
  }

  const netBenefitOfSubmitting = roundCents(refundAfterDeductible - lostBREValue_NPV);
  // Tie (netBenefit === 0) goes to self-pay: preserve the streak when in doubt.
  const recommendation = netBenefitOfSubmitting > 0 ? 'einreichen' : 'selbst_zahlen';

  const breakdown: GCP_Result['breakdown'] = {
    year,
    relevantAmount: settled.relevantAmount,
    selbstbehalt: settled.selbstbehalt,
    refundAfterDeductible,
    currentStreakYears,
    alreadyReimbursed: settled.alreadyReimbursed,
    alreadyBroken,
    lostBREValue_NPV,
    ladderTerms,
    discountRate,
    claimFreeProbability,
  };

  return {
    recommendation,
    netBenefitOfSubmitting,
    breakdown,
    explanation: buildExplanation(recommendation, netBenefitOfSubmitting, breakdown),
  };
}

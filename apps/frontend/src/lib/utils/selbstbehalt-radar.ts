// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Selbstbehalt-Ausschöpfung & Günstigerprüfungs-Schwellen-Radar (issue #234).
 *
 * A forward-looking, live view for the **current** Leistungsjahr that turns the
 * retrospective Günstigerprüfung engine (`guenstiger-pruefung.ts`) into an everyday
 * traffic-light (Ampel): how far the year's cumulative reimbursable sum `R_Y` fills
 * the annual Selbstbehalt `S`, and how close it is to the submit threshold
 * `S + NPV(ΔBRE)`.
 *
 * Everything is derived from the **same** engine — no reimplemented decision rule
 * (architecture §8.5, acceptance criterion "gemeinsame Quelle, keine Doppelrechnung"):
 * - the Ampel state and `alreadyBroken` come from {@link calculateGCP};
 * - the threshold marker uses {@link calculateBRELadderNPV} for the **potential**
 *   NPV, so `S + NPV` has a fixed position even while the year is still under `S`
 *   (where `calculateGCP` reports NPV = 0, because submitting there is inconsequential).
 *
 * Pure and deterministic — inject `asOf` for reproducible tests.
 */

import {
  brePremiumOfYear,
  roundCents,
  type BREStructure,
  type DateInput,
  type InsuredPerson,
} from '@selbstbehalt/shared';

import {
  calculateBRELadderNPV,
  calculateGCP,
  emptyYear,
  settleYear,
  type GCP_Result,
  type GCP_YearAggregate,
  type GCP_YearInput,
} from '#lib/utils/guenstiger-pruefung.js';

/**
 * The four everyday states of the Ampel (architecture §8.5.1 / §8.5.3):
 * - `unter_sb` — no component pays out (R_Y ≤ S): submitting is inconsequential (no
 *   refund, streak safe).
 * - `sb_erreicht_unter_schwelle` — S < R_Y ≤ threshold: submitting now still costs
 *   more BRE than it returns; waiting/self-paying preserves the streak.
 * - `ueber_schwelle` — R_Y > threshold: submitting the whole year is worthwhile.
 * - `bereits_gebrochen` — realised reimbursements already exceed S: the streak for
 *   the year is irrevocably gone, so submit everything (no further BRE at stake).
 */
export type SBRadarState =
  'unter_sb' | 'sb_erreicht_unter_schwelle' | 'ueber_schwelle' | 'bereits_gebrochen';

/** Inputs for {@link computeSelbstbehaltRadar}: the engine's, with a ladder that may be missing. */
export type SBRadarInput = Omit<GCP_YearInput, 'breStructure'> & {
  /** The insured person's BRE ladder, or `null` when none is configured. */
  breStructure: BREStructure | null;
};

/** The computed radar for one insured person × current Leistungsjahr. */
export interface SBRadar {
  /** The Leistungsjahr described. */
  year: number;
  /** Cumulative relevant amount R_Y for the year. */
  R_Y: number;
  /** Annual deductible S (`GCP_Settlement.selbstbehalt`). */
  selbstbehalt: number;
  /**
   * Potential NPV(ΔBRE) — the BRE loss submitting *would* incur once the year
   * crosses S. Drawn even below S (unlike the engine's `lostBREValue_NPV`, which is
   * 0 there). Zero when the streak is already broken or no BRE ladder is configured.
   */
  npvThreshold: number;
  /**
   * Submit threshold, the second thermometer marker: `S + npvThreshold`, plus what is left
   * of the main component's deductible where only another component pays out so far.
   */
  gcpThreshold: number;
  /** SB exhaustion `min(R_Y, S) / S`, clamped to [0, 1]; `1` when S ≤ 0. */
  sbExhaustion: number;
  /** Remaining amount until submitting becomes worthwhile: `max(0, gcpThreshold − R_Y)`. */
  restBisEinreichen: number;
  /** The Ampel state. */
  state: SBRadarState;
  /** Whether the streak for the year is already, irrevocably broken. */
  alreadyBroken: boolean;
  /**
   * The full engine verdict for the year (for linking / detail), or `null` when no
   * BRE ladder is configured — mirroring the `/insured/[id]` handling.
   */
  gcp: GCP_Result | null;
}

/**
 * Sort priority for {@link SBRadarState} — lower sorts first. Surfaces the most
 * actionable person first on the start page (issue #261): "Einreichen lohnt" must
 * not sit below two cards where submitting is currently inconsequential.
 * `unter_sb` and `bereits_gebrochen` tie at the lowest priority — one has nothing
 * yet to submit, the other has nothing left to lose, so neither needs attention.
 */
const STATE_PRIORITY: Record<SBRadarState, number> = {
  ueber_schwelle: 0,
  sb_erreicht_unter_schwelle: 1,
  unter_sb: 2,
  bereits_gebrochen: 2,
};

/** Sort priority for {@link SBRadarState} (lower = more actionable, sorts first). */
export function ampelPriority(state: SBRadarState): number {
  return STATE_PRIORITY[state];
}

/**
 * Compute the Selbstbehalt/Günstigerprüfung radar for one insured person and one
 * (current) Leistungsjahr. See {@link SBRadar} for the returned figures.
 */
export function computeSelbstbehaltRadar(input: SBRadarInput): SBRadar {
  const { year, components, breStructure, ...forecast } = input;
  const settled = settleYear(components);
  const { selbstbehalt, refundAfterDeductible, breaksStreak, alreadyBroken } = settled;
  const R_Y = settled.relevantAmount;

  // Full verdict via the shared engine (null when no ladder — same as /insured/[id]).
  const gcp = breStructure ? calculateGCP({ year, components, breStructure, ...forecast }) : null;

  // Potential NPV(ΔBRE) for the threshold marker — full, even below S. Zero when the
  // streak is already broken (no further BRE to lose), when only a component outside the
  // BRE pays out, or when no ladder is configured.
  const nothingToLose = alreadyBroken || (refundAfterDeductible > 0 && !breaksStreak);
  const npvThreshold =
    breStructure && !nothingToLose
      ? calculateBRELadderNPV({ year, breStructure, ...forecast }).npv
      : 0;

  const state: SBRadarState = alreadyBroken
    ? 'bereits_gebrochen'
    : refundAfterDeductible === 0
      ? 'unter_sb'
      : refundAfterDeductible > npvThreshold
        ? 'ueber_schwelle'
        : 'sb_erreicht_unter_schwelle';

  // Further costs first fill the main component's deductible before they are paid out. Below
  // S that rest is part of `selbstbehalt` already.
  const stillToFill = state === 'sb_erreicht_unter_schwelle' ? settled.openDeductible : 0;
  const gcpThreshold = roundCents(selbstbehalt + npvThreshold + stillToFill);
  const restBisEinreichen = roundCents(Math.max(0, gcpThreshold - R_Y));
  const sbExhaustion = selbstbehalt > 0 ? Math.min(1, Math.max(0, R_Y / selbstbehalt)) : 1;

  return {
    year,
    R_Y,
    selbstbehalt,
    npvThreshold,
    gcpThreshold,
    sbExhaustion,
    restBisEinreichen,
    state,
    alreadyBroken,
    gcp,
  };
}

/**
 * {@link computeSelbstbehaltRadar} for one versicherte Person: the tariff side comes from
 * the person, the forecast parameters from the settings. `years` are the person's
 * aggregates; a year without invoices is a real zero.
 */
export function radarForPerson(
  person: Pick<InsuredPerson, 'components' | 'bre_structure'>,
  years: readonly GCP_YearAggregate[],
  year: number,
  settings: Pick<SBRadarInput, 'discountRate' | 'claimFreeProbability'>,
  asOf?: DateInput,
): SBRadar {
  return computeSelbstbehaltRadar({
    year,
    components: years.find((y) => y.year === year)?.components ?? emptyYear(person.components),
    breStructure: person.bre_structure ?? null,
    premiumOf: (y) => brePremiumOfYear(person.components, y),
    discountRate: settings.discountRate,
    claimFreeProbability: settings.claimFreeProbability,
    asOf,
  });
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Selbstbehalt radar in the words of „Familie" (docs/architecture.md §5.2, §8.5): does
// submitting this year's invoices pay off? Nothing is decided here, the verdict is the one
// of the engine.

import { formatEur, roundCents } from '@selbstbehalt/shared';

import type { SBRadar } from './selbstbehalt-radar.js';
import { isWorthSubmitting } from './today-tasks.js';

export interface YearStatus {
  title: string;
  /** What the year's invoices add up to. */
  collected: string;
  /** From when on submitting pays off. */
  threshold: string;
  /** The answer where there is no title. */
  short: string;
  tone: 'collecting' | 'worth' | 'waiting';
  /** Shares of the bar from 0 to 1, `null` where nothing has to be reached first. */
  bar: {
    collected: number;
    /** Where the Selbstbehalt lies, `null` when it is the end of the bar itself. */
    selbstbehalt: number | null;
  } | null;
}

export function yearStatus(
  radar: SBRadar,
  { awaitingSettlement, isOver }: { awaitingSettlement: boolean; isOver: boolean },
): YearStatus {
  const { state, R_Y, selbstbehalt, gcpThreshold } = radar;
  const collected = `${formatEur(R_Y)} gesammelt`;

  const length = Math.max(gcpThreshold, R_Y);
  const base = {
    collected,
    bar:
      gcpThreshold > 0
        ? {
            collected: Math.max(0, R_Y) / length,
            selbstbehalt: selbstbehalt > 0 && selbstbehalt < length ? selbstbehalt / length : null,
          }
        : null,
  };

  if (state === 'bereits_gebrochen') {
    const used = 'Selbstbehalt aufgebraucht';
    return {
      ...base,
      title: 'Einreichen lohnt sich',
      threshold: used,
      short: used,
      tone: 'worth',
    };
  }

  const threshold =
    gcpThreshold > 0 ? `lohnt ab ${formatEur(gcpThreshold)}` : 'lohnt ab der ersten Rechnung';
  if (isWorthSubmitting(radar)) {
    return {
      ...base,
      title: 'Einreichen lohnt sich',
      threshold,
      short: 'Einreichen lohnt sich',
      tone: 'worth',
    };
  }
  if (awaitingSettlement) {
    return {
      ...base,
      title: 'Eingereicht, Abrechnung offen',
      threshold,
      short: 'Abrechnung offen',
      tone: 'waiting',
    };
  }
  const title =
    gcpThreshold === 0
      ? 'Einreichen lohnt sich ab der ersten Rechnung'
      : isOver
        ? 'Einreichen lohnt sich nicht'
        : 'Einreichen lohnt sich noch nicht';
  return { ...base, title, threshold, short: threshold, tone: 'collecting' };
}

/** One line of the sum behind a verdict. */
export interface CalculationRow {
  label: string;
  amount: number;
  /** The result of the lines above it. */
  total?: boolean;
}

/** How the year's verdict comes about, from the figures of the radar. */
export function yearCalculation(radar: SBRadar): CalculationRow[] {
  const { year, R_Y, selbstbehalt, npvThreshold, gcpThreshold } = radar;
  if (radar.state === 'bereits_gebrochen') {
    return [
      { label: `Gesammelt ${year}`, amount: R_Y },
      { label: 'Selbstbehalt', amount: -selbstbehalt },
      { label: 'Die Kasse zahlt', amount: roundCents(R_Y - selbstbehalt), total: true },
    ];
  }

  // Part of the threshold where only a smaller component pays out so far.
  const stillOpen = roundCents(gcpThreshold - selbstbehalt - npvThreshold);
  const difference = roundCents(R_Y - gcpThreshold);
  return [
    { label: 'Selbstbehalt', amount: selbstbehalt },
    ...(npvThreshold > 0
      ? [{ label: 'Rückerstattung, die du verlierst', amount: npvThreshold }]
      : []),
    ...(stillOpen > 0 ? [{ label: 'Noch offener Selbstbehalt', amount: stillOpen }] : []),
    { label: 'Einreichen lohnt ab', amount: gcpThreshold, total: true },
    { label: `Gesammelt ${year}`, amount: R_Y },
    isWorthSubmitting(radar)
      ? { label: 'Vorteil beim Einreichen', amount: difference, total: true }
      : { label: 'Es fehlen', amount: -difference, total: true },
  ];
}

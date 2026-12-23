// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { fixedLadder } from '@selbstbehalt/shared/testing';

import { computeSelbstbehaltRadar, type SBRadar } from './selbstbehalt-radar.js';
import { yearCalculation, yearStatus } from './year-status.js';

interface Year {
  R_Y: number;
  selbstbehalt?: number;
  alreadyReimbursed?: number;
  /** One year without a claim pays this much back. */
  refund?: number;
}

/** The radar as the engine builds it, so these words always fit its figures. */
function radar({ R_Y, selbstbehalt = 600, alreadyReimbursed = 0, refund = 0 }: Year): SBRadar {
  return computeSelbstbehaltRadar({
    year: 2026,
    components: [{ selfRetention: selbstbehalt, breRelevant: true, R_Y, alreadyReimbursed }],
    breStructure: refund > 0 ? fixedLadder('2025-01-01', refund) : null,
    premiumOf: () => 1,
    discountRate: 0,
    claimFreeProbability: 0,
    asOf: '2026-06-15',
  });
}

const OPEN = { awaitingSettlement: false, isOver: false };
/** `formatEur` separates the unit with a no-break space. */
const plain = (text: string) => text.replaceAll('\u00a0', ' ');

describe('yearStatus', () => {
  it('says from when on submitting pays off', () => {
    const status = yearStatus(radar({ R_Y: 300, refund: 400 }), OPEN);
    expect(status).toMatchObject({
      title: 'Einreichen lohnt sich noch nicht',
      tone: 'collecting',
      bar: { collected: 0.3, selbstbehalt: 0.6 },
    });
    expect(plain(status.collected)).toBe('300,00 € gesammelt');
    expect(plain(status.short)).toBe('lohnt ab 1.000,00 €');
  });

  it('no longer says „noch" about a year that is over', () => {
    const status = yearStatus(radar({ R_Y: 300 }), { ...OPEN, isOver: true });
    expect(status.title).toBe('Einreichen lohnt sich nicht');
  });

  it('needs no mark where the Selbstbehalt is the threshold itself', () => {
    expect(yearStatus(radar({ R_Y: 300 }), OPEN).bar).toEqual({
      collected: 0.5,
      selbstbehalt: null,
    });
  });

  it('fills the bar once the threshold is passed', () => {
    const status = yearStatus(radar({ R_Y: 1200, refund: 400 }), OPEN);
    expect(status).toMatchObject({
      title: 'Einreichen lohnt sich',
      tone: 'worth',
      bar: { collected: 1, selbstbehalt: 0.5 },
    });
    expect(status.short).toBe('Einreichen lohnt sich');
  });

  it('speaks of a used up Selbstbehalt once the insurer pays', () => {
    const status = yearStatus(radar({ R_Y: 800, alreadyReimbursed: 700 }), OPEN);
    expect(status).toMatchObject({
      title: 'Einreichen lohnt sich',
      short: 'Selbstbehalt aufgebraucht',
      tone: 'worth',
    });
  });

  it('waits for the insurer while something is submitted', () => {
    const status = yearStatus(radar({ R_Y: 300 }), { ...OPEN, awaitingSettlement: true });
    expect(status).toMatchObject({ title: 'Eingereicht, Abrechnung offen', tone: 'waiting' });
  });

  it('has nothing to collect for without a Selbstbehalt and a refund', () => {
    const status = yearStatus(radar({ R_Y: 0, selbstbehalt: 0 }), OPEN);
    expect(status).toMatchObject({
      title: 'Einreichen lohnt sich ab der ersten Rechnung',
      threshold: 'lohnt ab der ersten Rechnung',
      bar: null,
    });
  });
});

describe('yearCalculation', () => {
  it('ends with what is still missing', () => {
    expect(yearCalculation(radar({ R_Y: 300, refund: 400 }))).toEqual([
      { label: 'Selbstbehalt', amount: 600 },
      { label: 'Rückerstattung, die du verlierst', amount: 400 },
      { label: 'Einreichen lohnt ab', amount: 1000, total: true },
      { label: 'Gesammelt 2026', amount: 300 },
      { label: 'Es fehlen', amount: 700, total: true },
    ]);
  });

  it('ends with the advantage once it pays off', () => {
    expect(yearCalculation(radar({ R_Y: 1200, refund: 400 })).at(-1)).toEqual({
      label: 'Vorteil beim Einreichen',
      amount: 200,
      total: true,
    });
  });

  it('shows what the insurer pays once the Selbstbehalt is used up', () => {
    expect(yearCalculation(radar({ R_Y: 800, alreadyReimbursed: 700 }))).toEqual([
      { label: 'Gesammelt 2026', amount: 800 },
      { label: 'Selbstbehalt', amount: -600 },
      { label: 'Die Kasse zahlt', amount: 200, total: true },
    ]);
  });
});

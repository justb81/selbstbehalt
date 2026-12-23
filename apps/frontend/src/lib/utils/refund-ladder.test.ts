// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { breLadder, component, fixedLadder, premium, staffel } from '@selbstbehalt/shared/testing';

import {
  formatPremiums,
  ladderForm,
  ladderLevels,
  ladderSummary,
  nextStep,
  refundStanding,
  stepLabel,
} from './refund-ladder.js';

const AS_OF = new Date(2026, 5, 15);
/** `formatEur` separates the unit with a no-break space. */
const plain = (text: string | undefined) => text?.replaceAll('\u00a0', ' ');

const HALF = { claim_free_years: 1, bre_years: 1, pct_of_premium: 50 };
const ONE = { claim_free_years: 2, bre_years: 1, pct_of_premium: 100 };

describe('formatPremiums', () => {
  it.each([
    [1, '1 Beitrag'],
    [2, '2 Beiträge'],
    [1.5, '1,5 Beiträge'],
  ])('words %s', (n, text) => {
    expect(formatPremiums(n)).toBe(text);
  });
});

describe('ladderSummary', () => {
  it.each([
    ['nothing', null, 'keine'],
    ['monthly premiums', breLadder(null), '1 bis 3 Beiträge'],
    ['parts of a premium', staffel([HALF, ONE], null), '0,5 bis 1 Beitrag'],
    ['one amount for all levels', fixedLadder(null, 300, 300), '300,00 €'],
    ['growing amounts', fixedLadder(null, 200, 500), '200,00 € bis 500,00 €'],
    [
      'both units',
      staffel([HALF, { claim_free_years: 2, fixed_amount_eur: 300 }], null),
      '2 Stufen',
    ],
  ])('sums up %s', (_what, bre, text) => {
    expect(plain(ladderSummary(bre))).toBe(text);
  });
});

describe('refundStanding', () => {
  const insured = (streakStart: string | null) => ({
    bre_structure: breLadder(streakStart),
    components: [component({ premiums: premium(400) })],
  });

  it('is empty without a premium refund', () => {
    expect(refundStanding({ components: [] }, false, AS_OF)).toBeNull();
  });

  it('names the level reached and the next one', () => {
    expect(refundStanding(insured('2024-01-01'), false, AS_OF)).toEqual({
      label: 'Rückerstattung jetzt',
      detail: 'Stufe 2 von 3, nächste in 1 Jahr',
      amount: 800,
    });
  });

  it('says when the top is reached', () => {
    expect(refundStanding(insured('2019-01-01'), false, AS_OF)).toMatchObject({
      detail: 'Stufe 3 von 3, mehr gibt es nicht',
      amount: 1200,
    });
  });

  it('looks ahead before the first level', () => {
    expect(refundStanding(insured('2026-01-01'), false, AS_OF)).toMatchObject({
      label: 'Rückerstattung in Aussicht',
      detail: 'Erste Stufe in 1 Jahr',
    });
  });

  it('is lost for the year once the insurer pays', () => {
    expect(refundStanding(insured('2024-01-01'), true, AS_OF)).toMatchObject({
      label: 'Rückerstattung 2026',
      amount: null,
    });
  });
});

describe('the form', () => {
  it('starts with one premium after one year', () => {
    expect(ladderForm(null)).toEqual({
      unit: 'premiums',
      steps: [{ years: 1, premiums: 1, euro: null }],
    });
  });

  it('reads a share of the premium as a part of it, lowest level first', () => {
    expect(ladderForm(staffel([ONE, HALF], null))).toEqual({
      unit: 'premiums',
      steps: [
        { years: 1, premiums: 0.5, euro: null },
        { years: 2, premiums: 1, euro: null },
      ],
    });
  });

  it('keeps fixed amounts and gives them back unchanged', () => {
    const form = ladderForm(fixedLadder(null, 200, 500));
    expect(form.unit).toBe('euro');
    expect(ladderLevels(form)).toEqual(fixedLadder(null, 200, 500).levels);
  });

  it('enters premiums as whole ones', () => {
    expect(
      ladderLevels({ unit: 'premiums', steps: [{ years: 1, premiums: 1.5, euro: null }] }),
    ).toEqual([{ claim_free_years: 1, bre_years: 1.5, pct_of_premium: 100 }]);
  });

  it('is incomplete while an amount is missing', () => {
    const steps = [{ years: 1, premiums: null, euro: null }];
    expect(ladderLevels({ unit: 'premiums', steps })).toBeNull();
    expect(ladderLevels({ unit: 'euro', steps })).toBeNull();
  });

  it('suggests one year and one premium more for the next level', () => {
    expect(nextStep([{ years: 2, premiums: 2, euro: 300 }])).toEqual({
      years: 3,
      premiums: 3,
      euro: 300,
    });
    expect(nextStep([])).toEqual({ years: 1, premiums: 1, euro: null });
  });

  it.each([
    [1, true, 'Nach 1 Jahr'],
    [2, false, 'Nach 2 Jahren'],
    [3, true, 'Ab 3 Jahren'],
  ])('labels level %s', (years, isLast, label) => {
    expect(stepLabel({ years, premiums: 1, euro: null }, isLast)).toBe(label);
  });
});

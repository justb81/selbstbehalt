// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { BREStructure } from '@selbstbehalt/shared';
import { describe, expect, it } from 'vitest';
import { breLadder, component, fixedLadder, premium } from '@selbstbehalt/shared/testing';

import { calculateBRELadderNPV, type GCP_ComponentYear } from './guenstiger-pruefung.js';
import {
  ampelPriority,
  computeSelbstbehaltRadar,
  radarForPerson,
  type SBRadarInput,
  type SBRadarState,
} from './selbstbehalt-radar.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * Ladder from architecture §8.5.5: B(0)=0, B(1)=200, B(2)=350, B(3)=500; nMax=3.
 * With streak start 2022-07-01 and asOf 2024-07-01 → s=2, so the potential NPV is
 * the worked-example ≈750.21 € and the submit threshold is S + 750.21.
 */
function ladder525(currentStreakStart: string | null): BREStructure {
  return fixedLadder(currentStreakStart, 200, 350, 500);
}

/** One Tarifbaustein with these amounts over a premium that never changes. */
function radarInput({
  R_Y = 300,
  alreadyReimbursed = 0,
  selbstbehalt = 500,
  ...overrides
}: Partial<SBRadarInput> & {
  R_Y?: number;
  alreadyReimbursed?: number;
  selbstbehalt?: number;
} = {}): SBRadarInput {
  return {
    year: 2024,
    components: [{ selfRetention: selbstbehalt, breRelevant: true, R_Y, alreadyReimbursed }],
    breStructure: ladder525('2022-07-01'),
    premiumOf: () => 1, // ladder uses fixed_amount_eur → premium is irrelevant
    discountRate: 0.03,
    claimFreeProbability: 0.7,
    payoutMonth: 7,
    asOf: '2024-07-01',
    ...overrides,
  };
}

/** The potential NPV for the shared fixture (≈750.21 €). */
const FIXTURE_NPV = calculateBRELadderNPV({
  year: 2024,
  breStructure: ladder525('2022-07-01'),
  premiumOf: () => 1,
  discountRate: 0.03,
  claimFreeProbability: 0.7,
  payoutMonth: 7,
  asOf: '2024-07-01',
}).npv;

// ---------------------------------------------------------------------------
// The four Ampel states
// ---------------------------------------------------------------------------

describe('computeSelbstbehaltRadar — states', () => {
  it('unter_sb when R_Y ≤ S', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 300, selbstbehalt: 500 }));
    expect(radar.state).toBe('unter_sb');
    expect(radar.alreadyBroken).toBe(false);
  });

  it('sb_erreicht_unter_schwelle when S < R_Y ≤ threshold', () => {
    // threshold = 500 + ~750 = ~1250; R_Y = 800 is above S but below the threshold.
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 800, selbstbehalt: 500 }));
    expect(radar.state).toBe('sb_erreicht_unter_schwelle');
  });

  it('ueber_schwelle when R_Y > threshold', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 1400, selbstbehalt: 500 }));
    expect(radar.state).toBe('ueber_schwelle');
    expect(radar.restBisEinreichen).toBe(0);
  });

  it('bereits_gebrochen when realised reimbursements exceed S', () => {
    const radar = computeSelbstbehaltRadar(
      radarInput({ R_Y: 900, alreadyReimbursed: 600, selbstbehalt: 500 }),
    );
    expect(radar.state).toBe('bereits_gebrochen');
    expect(radar.alreadyBroken).toBe(true);
    // Streak already gone → no further BRE at stake → threshold collapses to S.
    expect(radar.npvThreshold).toBe(0);
    expect(radar.gcpThreshold).toBe(500);
  });

  it('realised refund exactly at S does not break the streak (strictly greater)', () => {
    const radar = computeSelbstbehaltRadar(
      radarInput({ R_Y: 500, alreadyReimbursed: 500, selbstbehalt: 500 }),
    );
    expect(radar.alreadyBroken).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Threshold, exhaustion and distance figures
// ---------------------------------------------------------------------------

describe('computeSelbstbehaltRadar — figures', () => {
  it('exposes the potential threshold S + NPV even while under the deductible', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 300, selbstbehalt: 500 }));
    // The engine reports 0 NPV under S, but the marker must still be placed.
    expect(radar.gcp?.breakdown.lostBREValue_NPV).toBe(0);
    expect(radar.npvThreshold).toBeCloseTo(FIXTURE_NPV, 2);
    expect(radar.npvThreshold).toBeGreaterThan(0);
    expect(radar.gcpThreshold).toBeCloseTo(500 + FIXTURE_NPV, 2);
  });

  it('computes sbExhaustion as min(R_Y, S)/S, clamped to [0, 1]', () => {
    expect(computeSelbstbehaltRadar(radarInput({ R_Y: 250, selbstbehalt: 500 })).sbExhaustion).toBe(
      0.5,
    );
    expect(
      computeSelbstbehaltRadar(radarInput({ R_Y: 5000, selbstbehalt: 500 })).sbExhaustion,
    ).toBe(1);
    expect(computeSelbstbehaltRadar(radarInput({ R_Y: 0, selbstbehalt: 500 })).sbExhaustion).toBe(
      0,
    );
  });

  it('computes restBisEinreichen as max(0, threshold − R_Y)', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 800, selbstbehalt: 500 }));
    expect(radar.restBisEinreichen).toBeCloseTo(500 + FIXTURE_NPV - 800, 2);
  });

  it('threshold NPV matches the shared engine helper (gemeinsame Quelle)', () => {
    const radar = computeSelbstbehaltRadar(radarInput());
    const expected = calculateBRELadderNPV({
      year: 2024,
      breStructure: ladder525('2022-07-01'),
      premiumOf: () => 1,
      discountRate: 0.03,
      claimFreeProbability: 0.7,
      payoutMonth: 7,
      asOf: '2024-07-01',
    }).npv;
    expect(radar.npvThreshold).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('computeSelbstbehaltRadar — edge cases', () => {
  it('S = 0 → exhaustion is 1 (no division by zero)', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 100, selbstbehalt: 0 }));
    expect(radar.sbExhaustion).toBe(1);
    expect(Number.isFinite(radar.sbExhaustion)).toBe(true);
  });

  it('no BRE ladder → gcp is null, threshold collapses to S', () => {
    const under = computeSelbstbehaltRadar(
      radarInput({ breStructure: null, R_Y: 300, selbstbehalt: 500 }),
    );
    expect(under.gcp).toBeNull();
    expect(under.npvThreshold).toBe(0);
    expect(under.gcpThreshold).toBe(500);
    expect(under.state).toBe('unter_sb');

    const over = computeSelbstbehaltRadar(
      radarInput({ breStructure: null, R_Y: 800, selbstbehalt: 500 }),
    );
    // No BRE to protect → above S is straight to "submit everything".
    expect(over.state).toBe('ueber_schwelle');
  });

  it('empty current year (R_Y = 0) → unter_sb with zero exhaustion', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ R_Y: 0, alreadyReimbursed: 0 }));
    expect(radar.state).toBe('unter_sb');
    expect(radar.sbExhaustion).toBe(0);
    expect(radar.R_Y).toBe(0);
  });

  it('is deterministic for a fixed asOf', () => {
    const a = computeSelbstbehaltRadar(radarInput());
    const b = computeSelbstbehaltRadar(radarInput());
    expect(a).toEqual(b);
  });
});

// ---------------------------------------------------------------------------
// ampelPriority (start page sort order, issue #261)
// ---------------------------------------------------------------------------

describe('ampelPriority', () => {
  it('ranks ueber_schwelle first (most actionable)', () => {
    expect(ampelPriority('ueber_schwelle')).toBeLessThan(
      ampelPriority('sb_erreicht_unter_schwelle'),
    );
  });

  it('ranks sb_erreicht_unter_schwelle above the consequence-free states', () => {
    expect(ampelPriority('sb_erreicht_unter_schwelle')).toBeLessThan(ampelPriority('unter_sb'));
    expect(ampelPriority('sb_erreicht_unter_schwelle')).toBeLessThan(
      ampelPriority('bereits_gebrochen'),
    );
  });

  it('ties unter_sb and bereits_gebrochen at the lowest priority', () => {
    expect(ampelPriority('unter_sb')).toBe(ampelPriority('bereits_gebrochen'));
  });

  it('sorts a mixed list with ueber_schwelle first', () => {
    const states: SBRadarState[] = [
      'unter_sb',
      'bereits_gebrochen',
      'ueber_schwelle',
      'sb_erreicht_unter_schwelle',
    ];
    const sorted = [...states].sort((a, b) => ampelPriority(a) - ampelPriority(b));
    expect(sorted[0]).toBe('ueber_schwelle');
    expect(sorted[1]).toBe('sb_erreicht_unter_schwelle');
    expect(sorted.slice(2)).toEqual(expect.arrayContaining(['unter_sb', 'bereits_gebrochen']));
  });
});

describe('computeSelbstbehaltRadar — several components', () => {
  const health = { selfRetention: 600, breRelevant: true, R_Y: 100, alreadyReimbursed: 0 };
  const dental = { selfRetention: 0, breRelevant: true, R_Y: 80, alreadyReimbursed: 0 };

  it('counts what the main component still takes until submitting is worthwhile', () => {
    const radar = computeSelbstbehaltRadar(radarInput({ components: [health, dental] }));
    // 80 € are paid out already, but they cost the refund. Further costs go to the main
    // component: 500 € of its Selbstbehalt first, then the rest of the refund.
    expect(radar).toMatchObject({ state: 'sb_erreicht_unter_schwelle', R_Y: 180 });
    expect(radar.restBisEinreichen).toBeCloseTo(500 + FIXTURE_NPV - 80, 2);
  });

  it('is worthwhile at once when only a component outside the BRE pays out', () => {
    const radar = computeSelbstbehaltRadar(
      radarInput({ components: [health, { ...dental, breRelevant: false }] }),
    );
    expect(radar).toMatchObject({
      state: 'ueber_schwelle',
      npvThreshold: 0,
      restBisEinreichen: 0,
    });
  });
});

describe('radarForPerson', () => {
  const settings = { discountRate: 0.05, claimFreeProbability: 0.5 };
  const base = radarInput(settings);
  const person = {
    components: [
      component({
        self_retention: 500,
        premiums: [...premium(1), ...premium(2, '2025-01-01')],
      }),
    ],
    bre_structure: breLadder('2022-07-01'),
  };

  it('takes the tariff from the person and the forecast parameters from the settings', () => {
    const radar = radarForPerson(
      person,
      [{ year: 2024, components: base.components as GCP_ComponentYear[] }],
      2024,
      settings,
      base.asOf,
    );
    expect(radar).toEqual(
      computeSelbstbehaltRadar({
        ...base,
        payoutMonth: undefined,
        breStructure: person.bre_structure,
        premiumOf: (year) => (year < 2025 ? 1 : 2),
      }),
    );
  });

  it('reads a year without invoices as a real zero', () => {
    const radar = radarForPerson(person, [], 2024, settings, base.asOf);
    expect(radar).toMatchObject({ R_Y: 0, selbstbehalt: 500, state: 'unter_sb' });
  });

  it('reports no engine verdict for a person without a BRE ladder', () => {
    const radar = radarForPerson(
      { ...person, bre_structure: undefined },
      [],
      2024,
      {},
      '2024-07-01',
    );
    expect(radar.gcp).toBeNull();
    expect(radar.state).toBe('unter_sb');
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import type { FeeScheduleTable } from './data/fee-schedule.js';
import goae from './data/goae.json' with { type: 'json' };
import goz from './data/goz.json' with { type: 'json' };
import { amountMatchesFee, amountMismatchReason, calculateAmount } from './charged-amount.js';

/** `Intl` separates the amount and € with a non-breaking space. */
const plain = (s: string) => s.replace(/\u00a0/g, ' ');

/** Cents as §5 GOÄ/GOZ round them: half a cent and more goes up. */
const cents = (n: number) => Math.floor(n * 100 + 0.5 + 1e-9) / 100;

describe('calculateAmount', () => {
  it('multiplies Basis, Faktor and Anzahl and rounds to cents', () => {
    expect(calculateAmount(5.83, 2.3, 1)).toBe(13.41);
    expect(calculateAmount(4.66, 2.3, 2)).toBe(21.44);
  });
});

describe('amountMatchesFee', () => {
  const figures = { baseAmount: 5.83, multiplier: 2.3, quantity: 1, chargedAmount: 13.41 };

  it('accepts the calculated amount', () => {
    expect(amountMatchesFee(figures)).toBe(true);
  });

  it('rejects a misread digit', () => {
    expect(amountMatchesFee({ ...figures, chargedAmount: 18.41 })).toBe(false);
    expect(amountMatchesFee({ ...figures, chargedAmount: 13.47 })).toBe(false);
  });

  it('rejects an amount that ignores the Anzahl', () => {
    expect(amountMatchesFee({ ...figures, quantity: 2 })).toBe(false);
  });

  it('accepts the reduced fee for inpatient treatment (§6a GOÄ, §7 GOZ)', () => {
    expect(amountMatchesFee({ ...figures, chargedAmount: 10.06 })).toBe(true); // − 25 %
    expect(amountMatchesFee({ ...figures, chargedAmount: 11.4 })).toBe(true); // − 15 %
    expect(amountMatchesFee({ ...figures, chargedAmount: 12.07 })).toBe(false); // − 10 %
  });

  it('has nothing to compare without a fee or without an amount', () => {
    expect(amountMatchesFee({ ...figures, baseAmount: 0 })).toBe(true);
    expect(amountMatchesFee({ ...figures, chargedAmount: 0 })).toBe(true);
    expect(amountMatchesFee({ ...figures, multiplier: NaN })).toBe(true);
  });

  // The tables hold the 1.0× fee rounded to cents, the law multiplies the exact
  // one. Every legally rounded amount must pass, for every Ziffer.
  it.each([
    ['GOÄ', goae as unknown as FeeScheduleTable],
    ['GOZ', goz as unknown as FeeScheduleTable],
  ])('never rejects a correctly rounded %s amount', (_name, table) => {
    const rejected: string[] = [];
    for (const e of Object.values(table.entries)) {
      if (!e.points || !table.pointValueCents || e.baseAmount <= 0) continue;
      const exact = (e.points * table.pointValueCents) / 100;
      for (const multiplier of [1, 1.15, 1.8, 2.3, 3.5]) {
        for (const quantity of [1, 2, 5]) {
          for (const chargedAmount of [
            cents(cents(exact * multiplier) * quantity),
            cents(exact * multiplier * quantity),
            cents(cents(cents(exact) * multiplier) * quantity),
          ]) {
            const f = { baseAmount: e.baseAmount, multiplier, quantity, chargedAmount };
            if (!amountMatchesFee(f)) rejected.push(`${e.ziffer} ${JSON.stringify(f)}`);
          }
        }
      }
    }
    expect(rejected).toEqual([]);
  });
});

describe('amountMismatchReason', () => {
  it('shows the calculation', () => {
    expect(
      plain(
        amountMismatchReason({
          baseAmount: 5.83,
          multiplier: 2.3,
          quantity: 1,
          chargedAmount: 18.41,
        }),
      ),
    ).toBe('Betrag 18,41 € passt nicht zur Ziffer: 5,83 € × 2,3 ergeben 13,41 €.');
  });

  it('names the Anzahl when it is not 1', () => {
    expect(
      plain(
        amountMismatchReason({
          baseAmount: 4.66,
          multiplier: 2.3,
          quantity: 2,
          chargedAmount: 10.72,
        }),
      ),
    ).toBe('Betrag 10,72 € passt nicht zur Ziffer: 4,66 € × 2,3 × 2 ergeben 21,44 €.');
  });
});

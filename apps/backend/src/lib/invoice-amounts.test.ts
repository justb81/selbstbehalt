// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { allocatePayouts, type RecognisedShare } from './invoice-amounts.js';

const share = (invoiceId: string, amount: number, extra: Partial<RecognisedShare> = {}) => ({
  invoiceId,
  insuredPersonId: 'anna',
  year: 2026,
  amount,
  selfRetention: 600,
  ...extra,
});

describe('allocatePayouts', () => {
  it('pays out nothing while the Selbstbehalt is not used up', () => {
    expect(allocatePayouts([share('a', 50)]).get('a')).toBe(0);
  });

  it('pays out only the part above the Selbstbehalt, then everything', () => {
    const payouts = allocatePayouts([share('a', 500), share('b', 250), share('c', 40)]);
    expect([...payouts]).toEqual([
      ['a', 0],
      ['b', 150],
      ['c', 40],
    ]);
  });

  it('pays out everything without a Selbstbehalt', () => {
    expect(allocatePayouts([share('a', 50, { selfRetention: 0 })]).get('a')).toBe(50);
  });

  it('keeps a separate Selbstbehalt per person', () => {
    const payouts = allocatePayouts([
      share('a', 700),
      share('b', 700, { insuredPersonId: 'mia', selfRetention: 300 }),
    ]);
    expect(payouts.get('a')).toBe(100);
    expect(payouts.get('b')).toBe(400);
  });

  it('draws on the Selbstbehalt of each Leistungsjahr an invoice spans', () => {
    const payouts = allocatePayouts([share('a', 700, { year: 2025 }), share('a', 650)]);
    expect(payouts.get('a')).toBe(150);
  });

  it('stays cent-exact over many small amounts', () => {
    const shares = Array.from({ length: 7 }, (_, i) => share(`i${i}`, 0.1, { selfRetention: 0.6 }));
    const payouts = allocatePayouts(shares);
    expect(payouts.get('i5')).toBe(0);
    expect(payouts.get('i6')).toBe(0.1);
  });
});

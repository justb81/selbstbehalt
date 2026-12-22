// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { joinFlagReasons, splitFlagReasons } from './flag-reasons.js';

describe('flag reasons', () => {
  it('survives a round trip with several reasons', () => {
    const reasons = ['Der Faktor ist zu hoch (§5 GOÄ).', 'Nur bis zum 12. Lebensjahr.'];
    expect(splitFlagReasons(joinFlagReasons(reasons))).toEqual(reasons);
  });

  it('stores nothing when there is no reason', () => {
    expect(joinFlagReasons([])).toBeNull();
    expect(splitFlagReasons(null)).toEqual([]);
    expect(splitFlagReasons(undefined)).toEqual([]);
    expect(splitFlagReasons('  ')).toEqual([]);
  });
});

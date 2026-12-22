// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0

import type { PositionYearRollup } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from './index.js';
import { loadPersonRollups } from './person-rollups.js';

vi.mock('./index.js', () => ({ api: { stats: { positions: vi.fn() } } }));

const positions = vi.mocked(api.stats.positions);
const rollup = { years: [] } as unknown as PositionYearRollup;

describe('loadPersonRollups', () => {
  beforeEach(() => positions.mockReset());

  it('keys each roll-up by insured person id', async () => {
    positions.mockResolvedValue(rollup);

    const result = await loadPersonRollups([{ id: 'a' }, { id: 'b' }]);

    expect([...result.rollups.keys()]).toEqual(['a', 'b']);
    expect(result.rollups.get('a')).toBe(rollup);
    expect(result.warning).toBeNull();
  });

  it('keeps the loaded roll-ups and names the missing ones', async () => {
    positions.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(rollup);

    const result = await loadPersonRollups([{ id: 'a' }, { id: 'b' }]);

    expect(result.rollups.get('a')).toBeNull();
    expect(result.rollups.get('b')).toBe(rollup);
    expect(result.warning).toBe('Selbstbehalt-Werte: 1 von 2 konnten nicht geladen werden.');
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { component, insuredPerson, premium } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import { likelyPremiumStart, premiumGroups } from './new-premiums.js';

describe('likelyPremiumStart', () => {
  it.each([
    ['the letter of November', new Date(2026, 10, 20), '2027-01-01'],
    ['catching up in January', new Date(2027, 0, 8), '2027-01-01'],
    ['the last day of June', new Date(2027, 5, 30), '2027-01-01'],
    ['the first day of July', new Date(2027, 6, 1), '2028-01-01'],
  ])('%s', (_name, asOf, expected) => {
    expect(likelyPremiumStart(asOf)).toBe(expected);
  });
});

describe('premiumGroups', () => {
  const history = [...premium(489.1, '2025-01-01'), ...premium(512.4, '2026-01-01')];
  const amounts = (persons: Parameters<typeof premiumGroups>[0], validFrom: string) =>
    premiumGroups(persons, validFrom).flatMap(({ rows }) =>
      rows.map(({ before, stored }) => [before, stored]),
    );

  it('starts from the premium that applies so far', () => {
    const person = insuredPerson({ cover: { premiums: history } });
    expect(amounts([person], '2027-01-01')).toEqual([[512.4, 512.4]]);
  });

  it('shows an entry of that very day as the one to correct', () => {
    const person = insuredPerson({ cover: { premiums: history } });
    expect(amounts([person], '2026-01-01')).toEqual([[489.1, 512.4]]);
  });

  it('leaves out who is no longer insured and what has not begun yet', () => {
    const ended = insuredPerson({ id: 'ip-2', end_date: '2026-12-31' });
    const later = insuredPerson({
      components: [component(), component({ id: 'comp-2', start_date: '2027-06-01' })],
    });
    const notYet = insuredPerson({ id: 'ip-3', cover: { start_date: '2027-06-01' } });
    const groups = premiumGroups([ended, later, notYet], '2027-01-01');
    expect(groups.map(({ person, rows }) => [person.id, rows.length])).toEqual([['ip-1', 1]]);
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { tariffComponentKindValues } from '../enums.js';
import { component, fullCover, premium } from '../testing/fixtures.js';
import {
  brePremiumOfYear,
  compareComponents,
  componentFor,
  coverOf,
  duplicateBenefitCategory,
  monthlyPremiumAt,
  premiumEntryAt,
  TARIFF_COMPONENT_LABELS,
  TARIFF_COMPONENT_SHORT_LABELS,
  tariffSummary,
} from './tariff.js';

const history = [
  { valid_from: '2024-01-01', monthly_premium: 400 },
  { valid_from: '2026-01-01', monthly_premium: 440 },
  { valid_from: '2027-01-01', monthly_premium: 480 },
];

describe('tariffSummary', () => {
  it('names each tariff, and the kind where there is none', () => {
    expect(
      tariffSummary([
        component({ tariff_name: 'Komfort Plus 600' }),
        component({ kind: 'pflege', tariff_name: null }),
        component({ kind: 'ausland', tariff_name: ' ' }),
      ]),
    ).toBe('Komfort Plus 600, Pflege, Ausland');
  });
});

describe('premiumEntryAt', () => {
  it.each([
    ['2024-01-01', 400],
    ['2025-12-31', 400],
    ['2026-01-01', 440],
    ['2026-12-31', 440],
    ['2030-06-01', 480],
  ])('takes the latest entry begun on %s', (date, expected) => {
    expect(premiumEntryAt(history, date).monthly_premium).toBe(expected);
  });

  it('knows nothing better than the first entry before it', () => {
    expect(premiumEntryAt(history, '2019-05-01').monthly_premium).toBe(400);
  });
});

describe('monthlyPremiumAt and brePremiumOfYear', () => {
  const components = [
    component({ premiums: history }),
    component({ id: 'c2', kind: 'pflege', bre_relevant: false, premiums: premium(58.9) }),
    component({ id: 'c3', kind: 'zahn', premiums: premium(32.1) }),
  ];

  it('adds up all components on a day', () => {
    expect(monthlyPremiumAt(components, '2026-07-01')).toBe(531);
    expect(monthlyPremiumAt([], '2026-07-01')).toBe(0);
  });

  it('counts only the relevant components, as they stood at the end of the year', () => {
    expect(brePremiumOfYear(components, 2025)).toBe(432.1);
    expect(brePremiumOfYear(components, 2026)).toBe(472.1);
    expect(brePremiumOfYear(components, 2027)).toBe(512.1);
  });
});

describe('compareComponents', () => {
  it('orders by kind, then by age', () => {
    const at = (id: string, kind: 'kranken' | 'zahn' | 'ausland', created_at: string) =>
      component({ id, kind, created_at });
    const sorted = [
      at('d', 'ausland', '2026-01-01T00:00:00Z'),
      at('c', 'zahn', '2026-02-01T00:00:00Z'),
      at('b', 'zahn', '2026-01-01T00:00:00Z'),
      at('e', 'zahn', '2026-02-01T00:00:00Z'),
      at('a', 'kranken', '2026-03-01T00:00:00Z'),
    ].sort(compareComponents);
    expect(sorted.map((c) => c.id)).toEqual(['a', 'b', 'c', 'e', 'd']);
  });
});

describe('componentFor', () => {
  const health = component({ included_benefits: fullCover('ambulant') });
  const dental = component({ id: 'c2', kind: 'zahn', included_benefits: fullCover('zahnersatz') });

  it('is the component that lists the area', () => {
    expect(componentFor([health, dental], 'zahnersatz')).toBe(dental);
  });

  it('is the main component for an area nobody lists or that is missing', () => {
    expect(componentFor([health, dental], 'hilfsmittel')).toBe(health);
    expect(componentFor([health, dental], null)).toBe(health);
    expect(componentFor([], 'ambulant')).toBeUndefined();
  });
});

describe('duplicateBenefitCategory', () => {
  it('finds the area two components list', () => {
    const a = component({ included_benefits: fullCover('ambulant', 'zahnersatz') });
    const b = component({ included_benefits: fullCover('zahnersatz') });
    expect(duplicateBenefitCategory([a, b])).toBe('zahnersatz');
    expect(duplicateBenefitCategory([a, component()])).toBeUndefined();
  });
});

describe('coverOf', () => {
  const start_date = '2024-01-01';
  const health = component({ included_benefits: fullCover('ambulant') });
  const care = component({ id: 'c2', kind: 'pflege' });

  it('joins the benefits of all components', () => {
    const dental = component({
      kind: 'zahn',
      start_date: '2026-04-01',
      included_benefits: fullCover('zahnersatz', 'zahnbehandlung'),
    });
    expect(coverOf({ start_date, components: [health, dental, care] })).toEqual({
      benefits: fullCover('ambulant', 'zahnersatz', 'zahnbehandlung'),
      coverageStart: start_date,
      laterStarts: { zahnersatz: '2026-04-01', zahnbehandlung: '2026-04-01' },
    });
  });

  it.each([
    ['the start is missing', { start_date: null, components: [health] }],
    ['no component has benefits', { start_date, components: [care] }],
    [
      'one that pays invoices has none entered',
      { start_date, components: [health, component({ kind: 'zahn' })] },
    ],
  ])('is unknown while %s', (_, person) => {
    expect(coverOf(person)).toBeNull();
  });
});

it('names every kind of component', () => {
  for (const labels of [TARIFF_COMPONENT_LABELS, TARIFF_COMPONENT_SHORT_LABELS]) {
    expect(Object.keys(labels)).toEqual([...tariffComponentKindValues]);
  }
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { resolveInvoiceBenefitCategories, type BenefitCategoryPosition } from './benefit-category';

const pos = (overrides: Partial<BenefitCategoryPosition> = {}): BenefitCategoryPosition => ({
  goae_category: 'GOZ',
  benefit_category: null,
  charged_amount: 100,
  ...overrides,
});

describe('resolveInvoiceBenefitCategories', () => {
  it('uses an explicit benefit_category for a fee-schedule position', () => {
    expect(
      resolveInvoiceBenefitCategories(
        [pos({ goae_category: 'GOÄ', benefit_category: 'ambulant' })],
        'arzt',
      ),
    ).toEqual(['ambulant']);
  });

  it('an explicit benefit_category (manual override) wins over the Auslagen derivation', () => {
    expect(
      resolveInvoiceBenefitCategories(
        [
          pos({ benefit_category: 'kieferorthopaedie', charged_amount: 300 }),
          pos({ goae_category: 'Material-/Laborkosten', benefit_category: 'zahnbehandlung' }),
        ],
        'kieferorthopaede',
      ),
    ).toEqual(['kieferorthopaedie', 'zahnbehandlung']);
  });

  it('falls back to the provider default when a fee-schedule position has no category', () => {
    expect(resolveInvoiceBenefitCategories([pos()], 'zahnarzt')).toEqual(['zahnbehandlung']);
    expect(resolveInvoiceBenefitCategories([pos()], 'kieferorthopaede')).toEqual([
      'kieferorthopaedie',
    ]);
  });

  it('falls back to sonstiges when no mapped provider type is known', () => {
    expect(resolveInvoiceBenefitCategories([pos()], 'sonstiges')).toEqual(['sonstiges']);
    expect(resolveInvoiceBenefitCategories([pos()], null)).toEqual(['sonstiges']);
  });

  it('derives Material-/Laborkosten from GOZ honorar dominance', () => {
    expect(
      resolveInvoiceBenefitCategories(
        [
          pos({ benefit_category: 'kieferorthopaedie', charged_amount: 300 }),
          pos({ benefit_category: 'zahnbehandlung', charged_amount: 100 }),
          pos({ goae_category: 'Material-/Laborkosten' }),
        ],
        'zahnarzt',
      ),
    ).toEqual(['kieferorthopaedie', 'zahnbehandlung', 'kieferorthopaedie']);
  });

  it('derives Auslagenersatz from GOÄ honorar, falling back to provider type on no honorar', () => {
    expect(
      resolveInvoiceBenefitCategories([pos({ goae_category: 'Auslagenersatz' })], 'arzt'),
    ).toEqual(['ambulant']);
  });
});

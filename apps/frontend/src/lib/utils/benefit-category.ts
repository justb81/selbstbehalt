// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Resolving the tariff {@link BenefitCategory} (Leistungsbereich) of an invoice's
 * positions. The whole-invoice provider default and the German display labels live in
 * `@selbstbehalt/shared` ({@link defaultBenefitCategoryForProvider},
 * {@link BENEFIT_CATEGORY_LABELS}) so the scan/review UI and this wiring stay in sync.
 *
 * {@link resolveInvoiceBenefitCategories} is the one answer to „which Leistungsbereich
 * does this position belong to" — `InvoiceForm` uses it when saving, and everything
 * that reads stored positions (refund capture, the Erstattungs explanation, the
 * cross-invoice prior claims) uses it too, so a position without a stored
 * `benefit_category` lands in the same bucket everywhere.
 *
 * Pure and injection-free so it is unit-testable in isolation.
 */
import {
  defaultBenefitCategoryForProvider,
  type BenefitCategory,
  type GoaeCategory,
  type ProviderType,
} from '@selbstbehalt/shared';

import {
  deriveAuslagenBenefitCategory,
  type AuslagenDerivationPosition,
} from './auslagen-benefit-category';

/** The minimum a position (under review or stored) must expose. */
export interface BenefitCategoryPosition {
  /** Fee schedule / non-fee-schedule category. */
  goae_category?: GoaeCategory | null;
  /** Benefit area seeded by the review (fee-table lookup / provider default) or pinned by the user. */
  benefit_category?: BenefitCategory | null;
  /** Billed amount, the weight of the Auslagen derivation. */
  charged_amount: number;
}

/**
 * The benefit category of every position of one invoice, in position order. An explicit
 * `benefit_category` (the review's seeded value or a manual override) always wins. The
 * §9-GOZ `Material-/Laborkosten` and §10-GOÄ `Auslagenersatz` Sammelpositionen have no
 * fee-table lookup, so their category is derived from the invoice's honorar positions —
 * amount-weighted dominance within the same Gebührenordnung. A bare fee-schedule
 * position falls back to the whole-invoice provider default (`sonstiges` when the
 * provider type is unknown).
 */
export function resolveInvoiceBenefitCategories(
  positions: BenefitCategoryPosition[],
  providerType: ProviderType | null | undefined,
): BenefitCategory[] {
  const provider = providerType ?? 'sonstiges';
  const honorarPositions: AuslagenDerivationPosition[] = positions.map((p) => ({
    goaeCategory: p.goae_category ?? null,
    benefitCategory: p.benefit_category ?? null,
    chargedAmount: p.charged_amount,
  }));
  return positions.map((p) => {
    if (p.benefit_category) return p.benefit_category;
    if (p.goae_category === 'Material-/Laborkosten') {
      return deriveAuslagenBenefitCategory(honorarPositions, 'GOZ', provider);
    }
    if (p.goae_category === 'Auslagenersatz') {
      return deriveAuslagenBenefitCategory(honorarPositions, 'GOÄ', provider);
    }
    return defaultBenefitCategoryForProvider(provider);
  });
}

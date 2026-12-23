// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test and seed data shared across the packages, published as
// `@selbstbehalt/shared/testing`. The package's main entry does not re-export it,
// so it never reaches an application bundle.
//
// The factories fill the required fields only. An optional field is absent unless
// a caller sets it, because "not stated" and `null` are meaningful inputs.

import type { IncludedBenefits } from '../schemas/included-benefits.js';
import type { BRELevel, BREStructure, InsuredPerson } from '../schemas/insured-person.js';
import type { Invoice, InvoiceStatus } from '../schemas/invoice.js';
import type { InvoicePosition } from '../schemas/invoice-position.js';
import type { BillingService } from '../schemas/billing-service.js';
import type { Provider } from '../schemas/provider.js';
import type { PremiumEntry, TariffComponent } from '../schemas/tariff-component.js';

/** A BRE ladder with the given levels. */
export function staffel(levels: BRELevel[], currentStreakStart: string | null): BREStructure {
  return { type: 'staffel', levels, current_streak_start: currentStreakStart };
}

/** The standard ladder: `n` claim-free years pay `n` monthly premiums in full. */
export function breLadder(currentStreakStart: string | null, levels = 3): BREStructure {
  return staffel(
    Array.from({ length: levels }, (_, i) => ({
      claim_free_years: i + 1,
      bre_years: i + 1,
      pct_of_premium: 100,
    })),
    currentStreakStart,
  );
}

/** A ladder of fixed refunds: `amounts[n - 1]` Euro after `n` claim-free years. */
export function fixedLadder(currentStreakStart: string | null, ...amounts: number[]): BREStructure {
  return staffel(
    amounts.map((amount, i) => ({ claim_free_years: i + 1, fixed_amount_eur: amount })),
    currentStreakStart,
  );
}

/** A tariff reimbursing the given benefit categories in full. */
export function fullCover(
  ...categories: IncludedBenefits['benefits'][number]['category'][]
): IncludedBenefits {
  return {
    benefits: categories.map((category) => ({ category, tiers: [{ up_to: null, pct: 100 }] })),
  };
}

/** A premium that has always been the same. */
export function premium(monthly_premium: number, valid_from = '2020-01-01'): PremiumEntry[] {
  return [{ valid_from, monthly_premium }];
}

/** A persisted Tarifbaustein, by default a health insurance over 200 € without benefits. */
export function component(overrides: Partial<TariffComponent> = {}): TariffComponent {
  return {
    id: 'comp-1',
    insured_person_id: 'ip-1',
    kind: 'kranken',
    self_retention: 0,
    bre_relevant: true,
    premiums: premium(200),
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

/**
 * A persisted versicherte Person. `cover` is merged into her one component; pass
 * `components` instead for several.
 */
export function insuredPerson({
  cover,
  ...overrides
}: Partial<InsuredPerson> & { cover?: Partial<TariffComponent> } = {}): InsuredPerson {
  const id = overrides.id ?? 'ip-1';
  return {
    id,
    contract_id: 'contract-1',
    person_id: 'person-1',
    person_name: 'Erika Mustermann',
    components: [component({ insured_person_id: id, ...cover })],
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

/** The derived status tracks; by default every track in its ground state. */
export function invoiceStatus(overrides: Partial<InvoiceStatus> = {}): InvoiceStatus {
  return {
    review: 'neu',
    clarification: 'keine_rückfrage',
    payment: 'offen',
    submission: 'nicht_eingereicht',
    asked_on: null,
    paid_on: null,
    ...overrides,
  };
}

/** A persisted invoice. `status` is merged over the ground state. */
export function invoice(
  overrides: Partial<Omit<Invoice, 'status'>> & { status?: Partial<InvoiceStatus> } = {},
): Invoice {
  const { status, ...fields } = overrides;
  return {
    id: 'inv-1',
    insured_person_id: 'ip-1',
    invoice_date: '2026-03-15',
    provider_id: 'prov-1',
    provider_name: 'Dr. Mustermann',
    billing_service_id: null,
    total_amount: 100,
    self_paid_amount: 0,
    created_at: '2026-03-15T10:00:00Z',
    ...fields,
    status: invoiceStatus(status),
  };
}

/** A persisted practice, by default the one of {@link invoice}. */
export function provider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: 'prov-1',
    name: 'Dr. Mustermann',
    provider_type: 'arzt',
    aliases: [],
    invoice_count: 1,
    created_at: '2026-03-15T10:00:00Z',
    ...overrides,
  };
}

/** A persisted billing service without any contact details. */
export function billingService(overrides: Partial<BillingService> = {}): BillingService {
  return {
    id: 'bill-1',
    name: 'Muster-Abrechnung GmbH',
    invoice_count: 1,
    created_at: '2026-03-15T10:00:00Z',
    ...overrides,
  };
}

/** A persisted invoice line: by default GOÄ 0001 at the Regelhöchstsatz. */
export function position(overrides: Partial<InvoicePosition> = {}): InvoicePosition {
  return {
    id: 'pos-1',
    invoice_id: 'inv-1',
    goae_number: '0001',
    goae_category: 'GOÄ',
    treatment_date: '2026-03-15',
    multiplier: 2.3,
    base_amount: 4.66,
    charged_amount: 10.72,
    ...overrides,
  };
}

// ── The Mustermann household ───────────────────────────────────────────────

export const MUSTERMANN_ERIKA = { name: 'Erika Mustermann', birth_date: '1985-03-12' };
export const MUSTERMANN_LENA = { name: 'Lena Mustermann', birth_date: '2015-09-04' };
export const MUSTERMANN_JONAS = { name: 'Jonas Mustermann', birth_date: '1982-11-30' };
export const MUSTERMANN_MAX = { name: 'Max Mustermann', birth_date: '1985-06-15' };

/** The insurer of the household's Vertrag. */
export const MUSTERMANN_INSURER = 'DKV';
/** Erika's health insurance. */
export const MUSTERMANN_ERIKA_COVER = {
  kind: 'kranken',
  self_retention: 600,
  premiums: [{ valid_from: '2024-01-01', monthly_premium: 452.3 }],
} satisfies Partial<TariffComponent>;
/** Lena's; her Selbstbehalt differs between the fixtures. */
export const MUSTERMANN_LENA_COVER = {
  kind: 'kranken',
  tariff_name: 'KinderSelect',
  premiums: [{ valid_from: '2024-01-01', monthly_premium: 168.5 }],
} satisfies Partial<TariffComponent>;

/** A rule-compliant GOÄ consultation: 4,66 € × 2,3. */
export const MUSTERMANN_BERATUNG = {
  goae_number: '0001',
  goae_category: 'GOÄ',
  multiplier: 2.3,
  base_amount: 4.66,
  charged_amount: 10.72,
} as const;

/** The finding on a personal service billed at factor 3,5. */
export const STEIGERUNG_FLAG_REASON =
  'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOÄ).';

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import {
  goaeCategoryValues,
  paymentStatusValues,
  reviewStatusValues,
  submissionStatusValues,
} from '../enums.js';
import { personCreateSchema, personUpdateSchema } from './person.js';
import { contractCreateSchema } from './contract.js';
import {
  insuredPersonCreateSchema,
  insuredPersonSchema,
  insuredPersonUpdateSchema,
  breStructureSchema,
} from './insured-person.js';
import { tariffComponentCreateSchema, tariffComponentUpdateSchema } from './tariff-component.js';
import { invoiceCreateSchema, invoiceSchema } from './invoice.js';
import { invoicePositionInputSchema, invoicePositionSchema } from './invoice-position.js';
import { billingServiceUpdateSchema } from './billing-service.js';
import { providerCreateSchema, providerUpdateSchema } from './provider.js';

const UUID = '3f9a8c2e-1d4b-4c6a-9e2f-7b1c0d5e6a7f';

describe('enums', () => {
  it('expose the values from §5.5', () => {
    expect(reviewStatusValues).toContain('geprüft');
    expect(paymentStatusValues).toContain('bezahlt');
    expect(submissionStatusValues).toContain('eingereicht');
    expect(goaeCategoryValues).toContain('GOÄ');
    expect(goaeCategoryValues).toContain('Auslagenersatz');
    expect(goaeCategoryValues).toContain('Arznei-/Hilfsmittel');
  });
});

describe('personCreateSchema', () => {
  it('requires a non-empty name', () => {
    expect(personCreateSchema.safeParse({ name: '' }).success).toBe(false);
    expect(personCreateSchema.safeParse({ name: 'Erika Mustermann' }).success).toBe(true);
  });

  it('rejects unknown fields outright (role is no longer part of a person)', () => {
    // role was removed in favour of the policyholder/insured relations. The
    // schema is strict, so an unknown key is a hard rejection (not a silent
    // drop) — a typo'd field name surfaces as a 400 instead of being lost.
    const result = personCreateSchema.safeParse({ name: 'X', role: 'primary' });
    expect(result.success).toBe(false);
  });

  it('partial update allows an empty object', () => {
    expect(personUpdateSchema.safeParse({}).success).toBe(true);
  });
});

describe('contractCreateSchema', () => {
  const base = {
    policyholder_id: UUID,
    insurer_name: 'DKV',
    type: 'vollversicherung' as const,
    start_date: '2024-01-01',
  };

  it('accepts a minimal valid contract (Hauptvertrag only)', () => {
    expect(contractCreateSchema.safeParse(base).success).toBe(true);
  });

  it('requires the Versicherungsnehmer (policyholder_id)', () => {
    const withoutHolder = { ...base, policyholder_id: undefined };
    expect(contractCreateSchema.safeParse(withoutHolder).success).toBe(false);
  });

  it('rejects an unknown contract type', () => {
    expect(contractCreateSchema.safeParse({ ...base, type: 'reise' }).success).toBe(false);
  });
});

const COMPONENT = {
  kind: 'kranken',
  premiums: [{ valid_from: '2024-01-01', monthly_premium: 450 }],
} as const;

describe('tariffComponentCreateSchema', () => {
  const parse = (over: Record<string, unknown>) =>
    tariffComponentCreateSchema.safeParse({ ...COMPONENT, ...over });

  it('sorts the premium history, oldest first', () => {
    const premiums = [
      { valid_from: '2026-01-01', monthly_premium: 480 },
      { valid_from: '2024-01-01', monthly_premium: 0 },
    ];
    expect(parse({ premiums }).data?.premiums).toEqual(premiums.toReversed());
    expect(tariffComponentUpdateSchema.parse({ premiums }).premiums).toEqual(premiums.toReversed());
  });

  it('refuses a history without entries or with two for one day', () => {
    expect(parse({ premiums: [] }).success).toBe(false);
    const twice = [...COMPONENT.premiums, { valid_from: '2024-01-01', monthly_premium: 9 }];
    expect(parse({ premiums: twice }).success).toBe(false);
  });

  it('rejects a typo’d field instead of silently dropping it', () => {
    // `self_retension` is a typo for `self_retention`; strict mode flags it as a
    // 400 rather than discarding the deductible and letting the DB default to 0.
    expect(parse({ self_retention: 600 }).success).toBe(true);
    expect(parse({ self_retension: 600 }).success).toBe(false);
  });

  it('rejects an unknown key inside a nested included_benefits block', () => {
    const benefit = { category: 'ambulant', tiers: [{ up_to: null, pct: 100 }] };
    expect(parse({ included_benefits: { benefits: [benefit] } }).success).toBe(true);
    expect(parse({ included_benefits: { benefits: [{ ...benefit, typo: 1 }] } }).success).toBe(
      false,
    );
  });
});

describe('insuredPersonCreateSchema', () => {
  const base = {
    contract_id: UUID,
    person_id: UUID,
    kvnr: 'A123456789',
    components: [COMPONENT],
  };

  it('requires a component, which an update cannot carry', () => {
    expect(insuredPersonCreateSchema.safeParse({ ...base, components: [] }).success).toBe(false);
    expect(insuredPersonUpdateSchema.safeParse({ kvnr: null }).success).toBe(true);
    expect(insuredPersonUpdateSchema.safeParse({ components: [COMPONENT] }).success).toBe(false);
  });

  it('accepts a minimal valid insured person', () => {
    expect(insuredPersonCreateSchema.safeParse(base).success).toBe(true);
  });

  it('requires the contract and person it links', () => {
    expect(insuredPersonCreateSchema.safeParse({ ...base, contract_id: undefined }).success).toBe(
      false,
    );
    expect(insuredPersonCreateSchema.safeParse({ ...base, person_id: undefined }).success).toBe(
      false,
    );
  });

  it('carries the joined person_name only on the read schema (#358)', () => {
    // The name lives in `persons`; the read DTO always carries it, writes never
    // accept it.
    expect(insuredPersonCreateSchema.safeParse({ ...base, person_name: 'Erika' }).success).toBe(
      false,
    );
    const read = {
      ...base,
      id: UUID,
      created_at: '2026-01-01T00:00:00.000Z',
      components: [
        {
          ...COMPONENT,
          id: UUID,
          insured_person_id: UUID,
          self_retention: 0,
          bre_relevant: true,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    expect(insuredPersonSchema.safeParse(read).success).toBe(false);
    expect(insuredPersonSchema.safeParse({ ...read, person_name: 'Erika' }).success).toBe(true);
  });

  it('validates a nested bre_structure', () => {
    const result = insuredPersonCreateSchema.safeParse({
      ...base,
      bre_structure: {
        type: 'staffel',
        levels: [{ claim_free_years: 1, bre_years: 1, pct_of_premium: 100 }],
        current_streak_start: '2024-01-01',
      },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a bre_structure with no levels', () => {
    expect(breStructureSchema.safeParse({ type: 'staffel', levels: [] }).success).toBe(false);
  });

  it('rejects pct_of_premium above 100', () => {
    expect(
      breStructureSchema.safeParse({
        type: 'staffel',
        levels: [{ claim_free_years: 1, bre_years: 1, pct_of_premium: 101 }],
      }).success,
    ).toBe(false);
  });
});

describe('invoiceCreateSchema', () => {
  const base = {
    insured_person_id: UUID,
    invoice_date: '2026-06-01',
    provider_name: 'Dr. Müller',
    total_amount: 85,
  };

  it('accepts a minimal valid invoice and defaults stay omittable', () => {
    expect(invoiceCreateSchema.safeParse(base).success).toBe(true);
  });

  it('rejects a client-set status (lifecycle is server-derived)', () => {
    expect(invoiceCreateSchema.safeParse({ ...base, status: 'neu' }).success).toBe(false);
  });

  it('accepts an optional Zahlungsziel and rejects a malformed one', () => {
    expect(invoiceCreateSchema.safeParse({ ...base, payment_due_date: '2026-07-01' }).success).toBe(
      true,
    );
    expect(invoiceCreateSchema.safeParse({ ...base, payment_due_date: null }).success).toBe(true);
    expect(invoiceCreateSchema.safeParse({ ...base, payment_due_date: '01.07.2026' }).success).toBe(
      false,
    );
  });

  it('stores an IBAN normalised and refuses a wrong digit', () => {
    expect(invoiceCreateSchema.parse({ ...base, iban: 'de89 3704 0044 0532 0130 00' }).iban).toBe(
      'DE89370400440532013000',
    );
    expect(invoiceCreateSchema.parse({ ...base, iban: null }).iban).toBeNull();
    expect(invoiceCreateSchema.safeParse({ ...base, iban: 'DE89370400440532013001' }).success).toBe(
      false,
    );
  });

  it('keeps payee and reference within what a GiroCode has room for', () => {
    const accepts = (fields: object) =>
      invoiceCreateSchema.safeParse({ ...base, ...fields }).success;
    expect(accepts({ payee_name: 'A'.repeat(70), payment_reference: '1'.repeat(140) })).toBe(true);
    expect(accepts({ payee_name: null, payment_reference: null })).toBe(true);
    expect(accepts({ payee_name: 'A'.repeat(71) })).toBe(false);
    expect(accepts({ payment_reference: '1'.repeat(141) })).toBe(false);
    expect(accepts({ payee_name: ' ' })).toBe(false);
  });

  it('read schema requires server-managed fields and the derived status object', () => {
    expect(invoiceSchema.safeParse(base).success).toBe(false);
    // A plain status string is no longer valid — status is the derived multivalue object.
    expect(
      invoiceSchema.safeParse({
        ...base,
        id: UUID,
        created_at: '2026-06-01T10:00:00Z',
        provider_id: UUID,
        billing_service_id: null,
        self_paid_amount: 0,
        status: 'neu',
      }).success,
    ).toBe(false);
    expect(
      invoiceSchema.safeParse({
        ...base,
        id: UUID,
        created_at: '2026-06-01T10:00:00Z',
        provider_id: UUID,
        billing_service_id: null,
        self_paid_amount: 0,
        status: {
          review: 'neu',
          clarification: 'keine_rückfrage',
          payment: 'offen',
          submission: 'nicht_eingereicht',
          asked_on: null,
          paid_on: null,
        },
      }).success,
    ).toBe(true);
  });
});

describe('provider schemas', () => {
  it('trim the name and need one', () => {
    expect(providerCreateSchema.parse({ name: ' Klinik am Park ' }).name).toBe('Klinik am Park');
    expect(providerCreateSchema.safeParse({ name: '  ' }).success).toBe(false);
  });

  it('only take an e-mail address one can write to', () => {
    expect(providerUpdateSchema.safeParse({ email: 'praxis' }).success).toBe(false);
    expect(providerUpdateSchema.safeParse({ email: 'praxis@example.org' }).success).toBe(true);
    expect(providerUpdateSchema.safeParse({ email: null }).success).toBe(true);
  });

  it('only take other spellings when updating', () => {
    expect(providerUpdateSchema.safeParse({ aliases: ['Kllnik am Pork'] }).success).toBe(true);
    expect(providerCreateSchema.safeParse({ name: 'A', aliases: [] }).success).toBe(false);
  });
});

describe('invoicePositionInputSchema', () => {
  const base = {
    goae_number: '0340',
    treatment_date: '2026-06-01',
    multiplier: 2.3,
    base_amount: 20.11,
    charged_amount: 46.25,
  };

  it('accepts a valid position', () => {
    expect(invoicePositionInputSchema.safeParse(base).success).toBe(true);
  });

  it('rejects a non-positive multiplier', () => {
    expect(invoicePositionInputSchema.safeParse({ ...base, multiplier: 0 }).success).toBe(false);
  });

  it('accepts goae_category: Auslagenersatz (§10 GOÄ) with charged = Anzahl × Basis', () => {
    const result = invoicePositionInputSchema.safeParse({
      ...base,
      goae_category: 'Auslagenersatz',
      base_amount: 20.11,
      charged_amount: 20.11, // quantity defaults to 1
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.goae_category).toBe('Auslagenersatz');
  });

  it('accepts an empty goae_number for Auslagenersatz — it has no Ziffer to bill under', () => {
    const result = invoicePositionInputSchema.safeParse({
      ...base,
      goae_number: '',
      goae_category: 'Auslagenersatz',
      base_amount: 20.11,
      charged_amount: 20.11,
    });
    expect(result.success).toBe(true);
  });

  it('accepts goae_category: Arznei-/Hilfsmittel with charged = Anzahl × Basis', () => {
    const result = invoicePositionInputSchema.safeParse({
      ...base,
      goae_number: '',
      goae_category: 'Arznei-/Hilfsmittel',
      quantity: 3,
      base_amount: 12.5,
      charged_amount: 37.5,
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.goae_category).toBe('Arznei-/Hilfsmittel');
  });

  it('rejects a non-fee-schedule position whose Gesamtbetrag ≠ Anzahl × Basis', () => {
    const result = invoicePositionInputSchema.safeParse({
      ...base,
      goae_number: '',
      goae_category: 'Arznei-/Hilfsmittel',
      quantity: 2,
      base_amount: 10,
      charged_amount: 25, // should be 20
    });
    expect(result.success).toBe(false);
  });

  it('does not apply the Anzahl × Basis rule to GOÄ positions (Basis × Faktor × Anzahl)', () => {
    // base × multiplier: 20.11 × 2.3 = 46.25, unrelated to quantity × base — must stay valid.
    expect(invoicePositionInputSchema.safeParse(base).success).toBe(true);
  });

  it('rejects an unknown goae_category', () => {
    expect(
      invoicePositionInputSchema.safeParse({ ...base, goae_category: 'sonstiges' }).success,
    ).toBe(false);
  });
});

describe('invoicePositionSchema (persisted read)', () => {
  const persisted = {
    id: UUID,
    invoice_id: UUID,
    goae_number: '0340',
    treatment_date: '2026-06-01',
    multiplier: 2.3,
    base_amount: 20.11,
    charged_amount: 46.25,
  };

  it('reads back a valid GOÄ position', () => {
    expect(invoicePositionSchema.safeParse(persisted).success).toBe(true);
  });

  // Reading must not enforce the write-time Anzahl × Basis invariant: pre-#248
  // Auslagenersatz rows were persisted with base_amount = 0 and a non-zero
  // charged_amount. The read schema has to deserialize them (migration 0005
  // backfills the Basis), otherwise the whole invoice is unreadable.
  it('accepts a legacy Auslagenersatz row where charged_amount ≠ Anzahl × Basis', () => {
    const result = invoicePositionSchema.safeParse({
      ...persisted,
      goae_number: '',
      goae_category: 'Auslagenersatz',
      base_amount: 0,
      charged_amount: 5,
    });
    expect(result.success).toBe(true);
  });

  // Migration 0005 backfills base = ROUND(charged / quantity, 2); a non-evenly-divisible
  // amount (quantity 3, charged 10 → base 3.33, 3 × 3.33 = 9.99) leaves a 1-cent residual
  // the read schema must still tolerate (the write schema would reject it — by design).
  it('accepts a backfilled non-divisible row (quantity 3, base 3.33, charged 10)', () => {
    const result = invoicePositionSchema.safeParse({
      ...persisted,
      goae_number: '',
      goae_category: 'Arznei-/Hilfsmittel',
      quantity: 3,
      base_amount: 3.33,
      charged_amount: 10,
    });
    expect(result.success).toBe(true);
  });
});

describe('billingServiceUpdateSchema', () => {
  const accepts = (value: unknown) => billingServiceUpdateSchema.safeParse(value).success;

  it('takes nothing but a web address for the portal, because it becomes a link', () => {
    expect(accepts({ portal_url: 'https://portal.example.org/login' })).toBe(true);
    expect(accepts({ portal_url: null })).toBe(true);
    expect(accepts({ portal_url: 'https://müller-abrechnung.example' })).toBe(true);
    expect(accepts({ portal_url: 'portal.example.org' })).toBe(false);
    expect(accepts({ portal_url: 'https://portal' })).toBe(false);
    expect(accepts({ portal_url: 'https://kein%20portal' })).toBe(false);
    expect(accepts({ portal_url: 'javascript:alert(1)' })).toBe(false);
  });

  it('keeps the name within what a GiroCode has room for', () => {
    expect(accepts({ name: 'x'.repeat(70) })).toBe(true);
    expect(accepts({ name: 'x'.repeat(71) })).toBe(false);
    expect(accepts({ name: ' ' })).toBe(false);
  });
});

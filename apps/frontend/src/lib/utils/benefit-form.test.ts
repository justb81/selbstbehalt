// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import {
  benefitCategoryValues,
  includedBenefitSchema,
  type Contract,
  type IncludedBenefit,
  type TariffComponent,
} from '@selbstbehalt/shared';
import { component, fullCover, insuredPerson } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  benefitFor,
  benefitForm,
  benefitOf,
  capLabel,
  conditionsLabel,
  counterparts,
  formProblem,
  insuranceYearHint,
  newLimit,
  rateLabel,
  sameBenefits,
  sampleAmount,
  sampleRefund,
  waitingHint,
  withBenefit,
  type BenefitForm,
} from './benefit-form.js';
import { familyMembers, findComponent } from './family.js';

const AS_OF = new Date(2026, 5, 15);
/** `formatEur` puts a no-break space before the sign. */
const plain = (text: string | undefined) => text?.replaceAll('\u00a0', ' ');

/** A dental area with every rule there is. */
const DENTAL: IncludedBenefit = {
  category: 'zahnersatz',
  waiting_period_months: 8,
  beihilfe_satz: 50,
  tiers: [
    { up_to: 5000, pct: 80 },
    { up_to: null, pct: 50 },
  ],
  limits: [{ scope: 'jahr', max_amount: 3000, age_min: 18, age_max: 65 }],
  annual_staffel: [
    { policy_year: 1, cumulative_cap: 1000 },
    { policy_year: 2, cumulative_cap: 2000 },
    { policy_year: 3, cumulative_cap: null },
  ],
};
const SIMPLE: IncludedBenefit = { category: 'ambulant', tiers: [{ up_to: null, pct: 100 }] };

const area = (rules: Partial<IncludedBenefit>): IncludedBenefit => ({
  category: 'ambulant',
  ...rules,
});
const form = (change: (form: BenefitForm) => void, benefit?: IncludedBenefit): BenefitForm => {
  const entered = benefitForm(benefit);
  change(entered);
  return entered;
};

describe('rateLabel', () => {
  it.each([
    ['100 %', area({})],
    ['80 %', area({ tiers: [{ up_to: null, pct: 80 }] })],
    ['80 / 50 %', DENTAL],
    ['66,67 %', area({ tiers: [{ up_to: null, pct: 66.67 }] })],
  ])('reads "%s"', (label, benefit) => expect(rateLabel(benefit)).toBe(label));
});

describe('conditionsLabel', () => {
  const limit = (rules: object) =>
    area({ limits: [{ scope: 'behandlung', max_amount: 600, ...rules }] });

  it.each([
    ['', SIMPLE],
    ['1 Monat Wartezeit', area({ waiting_period_months: 1 })],
    [
      'Erstes Jahr begrenzt',
      area({
        annual_staffel: [
          { policy_year: 1, cumulative_cap: 1000 },
          { policy_year: 2, cumulative_cap: null },
        ],
      }),
    ],
    [
      'Höchstens 1.000,00 € insgesamt',
      area({ annual_staffel: [{ policy_year: 1, cumulative_cap: 1000 }] }),
    ],
    ['Höchstens 600,00 € je Behandlung', limit({})],
    ['Höchstens 600,00 € je Behandlung ab 18 Jahren', limit({ age_min: 18 })],
    ['Höchstens 600,00 € je Behandlung bis 17 Jahre', limit({ age_max: 17 })],
    [
      '2 Höchstbeträge',
      area({
        limits: [
          { scope: 'jahr', max_amount: 1 },
          { scope: 'behandlung', max_amount: 1 },
        ],
      }),
    ],
    // Neither caps anything.
    ['', limit({ max_amount: null })],
    ['', area({ annual_staffel: [{ policy_year: 1, cumulative_cap: null }] })],
    [
      '8 Monate Wartezeit, erste 2 Jahre begrenzt, höchstens 3.000,00 € im Jahr von 18 bis 65 Jahren, 50 % trägt die Beihilfe',
      DENTAL,
    ],
  ])('reads "%s"', (label, benefit) => expect(plain(conditionsLabel(benefit))).toBe(label));
});

describe('benefitForm and benefitOf', () => {
  it('give back every rule they were given', () => {
    expect(benefitOf('zahnersatz', benefitForm(DENTAL))).toEqual(DENTAL);
    expect(benefitOf('ambulant', benefitForm(SIMPLE))).toEqual(SIMPLE);
  });

  it('start a new area with everything paid and no further rule', () => {
    expect(benefitOf('ambulant', benefitForm())).toEqual(SIMPLE);
  });

  it('write what is switched on, and only that', () => {
    const everything = form((f) => {
      f.byAmount = true;
      f.tiers = [{ upTo: 500, pct: 100 }];
      f.rest = 80;
      f.waiting = { on: true, months: 3 };
      f.firstYears = { on: true, caps: [{ amount: 1000 }], openEnd: false };
      f.limits = { on: true, rows: [{ ...newLimit(), amount: 300, from: 18, to: null }] };
      f.beihilfe = { on: true, pct: 70 };
    });
    const benefit = benefitOf('ambulant', everything);
    expect(benefit).toEqual({
      category: 'ambulant',
      tiers: [
        { up_to: 500, pct: 100 },
        { up_to: null, pct: 80 },
      ],
      waiting_period_months: 3,
      annual_staffel: [{ policy_year: 1, cumulative_cap: 1000 }],
      // The age was entered and switched off again.
      limits: [{ scope: 'jahr', max_amount: 300 }],
      beihilfe_satz: 70,
    });
    expect(includedBenefitSchema.safeParse(benefit).success).toBe(true);

    for (const rule of ['waiting', 'firstYears', 'limits', 'beihilfe'] as const) {
      everything[rule].on = false;
    }
    everything.byAmount = false;
    expect(benefitOf('ambulant', everything)).toEqual(SIMPLE);
  });

  it('name every year of a ladder that skips some', () => {
    const { firstYears } = benefitForm(
      area({
        annual_staffel: [
          { policy_year: 1, cumulative_cap: 500 },
          { policy_year: 3, cumulative_cap: 1500 },
          { policy_year: 5, cumulative_cap: null },
        ],
      }),
    );
    expect(firstYears).toEqual({
      on: true,
      caps: [{ amount: 500 }, { amount: 500 }, { amount: 1500 }, { amount: 1500 }],
      openEnd: true,
    });
  });

  it('keep a one-sided age', () => {
    const limited = area({
      tiers: SIMPLE.tiers,
      limits: [{ scope: 'jahr', max_amount: 100, age_max: 17 }],
    });
    expect(benefitOf('ambulant', benefitForm(limited))).toEqual(limited);
  });
});

describe('formProblem', () => {
  it('finds nothing in a valid form', () => {
    expect(formProblem(benefitForm(DENTAL))).toBeNull();
  });

  it.each<[string, (form: BenefitForm) => void]>([
    ['rate', (f) => Object.assign(f, { byAmount: false, rate: null })],
    ['rate', (f) => Object.assign(f, { byAmount: false, rate: 101 })],
    ['tier-0', (f) => (f.tiers[0]!.upTo = null)],
    ['tier-0', (f) => (f.tiers[0]!.upTo = 0)],
    ['tier-0', (f) => (f.tiers[0]!.upTo = 10.005)],
    ['tier-0-pct', (f) => (f.tiers[0]!.pct = -1)],
    ['tier-1', (f) => f.tiers.push({ upTo: 5000, pct: 60 })],
    ['rest', (f) => (f.rest = null)],
    ['waiting', (f) => (f.waiting.months = 0)],
    ['waiting', (f) => (f.waiting.months = 1.5)],
    ['cap-0', (f) => (f.firstYears.caps[0]!.amount = null)],
    ['cap-1', (f) => (f.firstYears.caps[1]!.amount = 999)],
    ['limit-0', (f) => (f.limits.rows[0]!.amount = null)],
    ['limit-0-from', (f) => Object.assign(f.limits.rows[0]!, { from: null, to: null })],
    ['limit-0-from', (f) => (f.limits.rows[0]!.to = 17.5)],
    ['limit-0-to', (f) => (f.limits.rows[0]!.to = 17)],
    ['beihilfe', (f) => (f.beihilfe.pct = 0)],
  ])('points to %s', (field, change) => {
    const entered = form(change, DENTAL);
    expect(formProblem(entered)).toEqual({ field, message: expect.stringMatching(/\.$/) });
    expect(benefitOf('zahnersatz', entered)).toBeNull();
  });

  it('does not look at what is switched off', () => {
    const entered = form((f) => {
      f.waiting.months = null;
      f.limits.rows = [newLimit()];
      f.waiting.on = f.limits.on = false;
    }, DENTAL);
    expect(formProblem(entered)).toBeNull();
  });
});

describe('the hints', () => {
  it('label the caps of the first years', () => {
    expect([0, 1].map(capLabel)).toEqual(['Im 1. Jahr', 'Bis zum 2. Jahr zusammen']);
  });

  it.each([
    ['Der Tarif zahlt erst nach einigen Monaten', false, 8, '2026-01-01'],
    ['Der Tarif zahlt erst nach einigen Monaten', true, null, '2026-01-01'],
    ['Versicherungsbeginn fehlt noch', true, 8, null],
    ['Zahlt ab 01.09.2026', true, 8, '2026-01-01'],
    ['Vorbei seit 15.06.2026', true, 3, '2026-03-15'],
  ])('say about a waiting period: %s', (hint, on, months, start) => {
    expect(waitingHint({ on, months }, start, AS_OF)).toBe(hint);
  });

  it.each([
    ['Versicherungsbeginn fehlt noch', null],
    ['Heute läuft das 1. Versicherungsjahr', '2026-01-01'],
    ['Heute läuft das 2. Versicherungsjahr', '2025-06-15'],
    ['Beginnt am 01.09.2027', '2027-09-01'],
  ])('say about the insurance year: %s', (hint, start) => {
    expect(insuranceYearHint(start, AS_OF)).toBe(hint);
  });
});

describe('the sample', () => {
  const known = { start: '2020-01-01', birthDate: '1985-01-01', asOf: AS_OF };

  it('suggests an amount above the last tier', () => {
    expect(sampleAmount(benefitForm())).toBe(1000);
    expect(sampleAmount(benefitForm(DENTAL))).toBe(7500);
    expect(sampleAmount(form((f) => (f.tiers[0]!.upTo = null), DENTAL))).toBe(1000);
  });

  it('needs no reason where only the rate counts', () => {
    const tiered = area({ tiers: DENTAL.tiers });
    expect(sampleRefund(tiered, 7500, known)).toEqual({ amount: 5250, note: undefined });
  });

  it('says why it is less than the rate promises', () => {
    const capped = area({ limits: [{ scope: 'jahr', max_amount: 300 }] });
    expect(sampleRefund(capped, 1000, known)).toEqual({
      amount: 300,
      note: expect.stringContaining('300 €'),
    });
  });

  it('is unknown when the start of the cover matters and is missing', () => {
    const unknown = { ...known, start: null };
    expect(sampleRefund(DENTAL, 1000, unknown)).toBeNull();
    expect(sampleRefund(SIMPLE, 1000, unknown)?.amount).toBe(1000);
  });
});

describe('withBenefit', () => {
  it('replaces one area and keeps the order of the tariff areas', () => {
    const before = fullCover('zahnersatz', 'stationaer');
    const after = withBenefit(before, 'ambulant', SIMPLE)!;
    const order = after.benefits.map(({ category }) => benefitCategoryValues.indexOf(category));
    expect(order).toHaveLength(3);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(benefitFor(withBenefit(after, 'zahnersatz', DENTAL), 'zahnersatz')).toBe(DENTAL);
  });

  it('is unknown again without the last area', () => {
    expect(withBenefit(fullCover('ambulant'), 'ambulant', null)).toBeNull();
    expect(withBenefit(null, 'ambulant', SIMPLE)).toEqual({ benefits: [SIMPLE] });
  });
});

describe('sameBenefits', () => {
  it('looks at the rules, not at how they are written', () => {
    expect(sameBenefits({ benefits: [area({})] }, { benefits: [SIMPLE] })).toBe(true);
    expect(
      sameBenefits(fullCover('ambulant', 'stationaer'), fullCover('stationaer', 'ambulant')),
    ).toBe(true);
    expect(sameBenefits(fullCover('ambulant'), fullCover('stationaer'))).toBe(false);
    expect(sameBenefits(null, fullCover('ambulant'))).toBe(false);
  });
});

describe('counterparts', () => {
  const contract = (id: string, insurer_name: string): Contract => ({
    id,
    policyholder_id: 'paul',
    insurer_name,
    contract_number: null,
    type: 'vollversicherung',
    start_date: '2020-01-01',
    end_date: null,
    notes: null,
    created_at: '2026-01-01T00:00:00Z',
  });
  /** The components of everyone, by contract. */
  function household(insured: [string, string, Partial<TariffComponent>[]][]) {
    const names = [...new Set(insured.map(([name]) => name))];
    return familyMembers(
      names.map((name) => ({
        id: name,
        name: `${name} Muster`,
        birth_date: null,
        created_at: '2026-01-01T00:00:00Z',
      })),
      insured.map(([name, contract_id, components], i) =>
        insuredPerson({
          id: `ip-${i}`,
          contract_id,
          person_id: name,
          components: components.map((c, j) => component({ id: `${name}-${i}-${j}`, ...c })),
        }),
      ),
      [contract('pkv', 'Muster-PKV'), contract('zusatz', 'Beispiel-Zahn')],
      AS_OF,
    );
  }
  const found = (members: ReturnType<typeof household>) =>
    counterparts(members, findComponent(members, 'Anna', 'Anna-0-0')!).map(
      ({ component }) => component.id,
    );

  it('finds the same kind of component with the same insurer', () => {
    const members = household([
      ['Anna', 'pkv', [{}]],
      ['Ben', 'pkv', [{}, { kind: 'pflege' }]],
      ['Mia', 'zusatz', [{}]],
    ]);
    expect(found(members)).toEqual(['Ben-1-0']);
  });

  it('lets the tariff decide between several of a kind', () => {
    const tariffs = [{ tariff_name: 'A' }, { tariff_name: 'B' }];
    const others: [string, string, Partial<TariffComponent>[]][] = [['Ben', 'pkv', tariffs]];
    expect(found(household([['Anna', 'pkv', [{ tariff_name: 'B' }]], ...others]))).toEqual([
      'Ben-1-1',
    ]);
    expect(found(household([['Anna', 'pkv', [{}]], ...others]))).toEqual([]);
  });
});

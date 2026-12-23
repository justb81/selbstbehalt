// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import type { IncludedBenefits } from '@selbstbehalt/shared';

import { computeErstattung, type ErstattungInput } from './erstattungs-engine';

/** The KFO benefit verbatim from docs/architecture.md §5.5. */
const KFO_BENEFITS: IncludedBenefits = {
  benefits: [
    {
      category: 'kieferorthopaedie',
      waiting_period_months: 8,
      beihilfe_satz: 0,
      tiers: [
        { up_to: 500, pct: 100 },
        { up_to: null, pct: 70 },
      ],
      limits: [
        { scope: 'behandlung', max_amount: 3000 },
        { scope: 'jahr', max_amount: null, age_max: 18 },
      ],
      annual_staffel: [
        { policy_year: 1, cumulative_cap: 1000 },
        { policy_year: 2, cumulative_cap: 2000 },
        { policy_year: 5, cumulative_cap: null },
      ],
    },
  ],
};

function input(overrides: Partial<ErstattungInput>): ErstattungInput {
  return {
    positions: [],
    benefits: { benefits: [] },
    invoiceDate: '2030-06-01',
    coverageStart: '2024-01-01',
    ...overrides,
  };
}

describe('computeErstattung — Schwellen-Staffel (tiers)', () => {
  it('splits the §5.5 KFO example into tranches (500 @ 100 %, rest @ 70 %)', () => {
    // coverage long enough that the annual_staffel cap is already unlimited (year ≥ 5).
    const result = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 2000 }],
        benefits: KFO_BENEFITS,
        invoiceDate: '2030-06-01',
        birthDate: '2020-01-01',
      }),
    );
    // 500 × 100 % + 1500 × 70 % = 1550
    expect(result.eligibleAmount).toBe(1550);
    expect(result.byCategory[0]).toMatchObject({
      category: 'kieferorthopaedie',
      chargedAmount: 2000,
      eligibleAmount: 1550,
      appliedPct: 77.5,
      cappedBy: 'tier',
    });
  });

  it('treats a missing tiers list as 100 % base', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'ambulant', chargedAmount: 120 }],
        benefits: { benefits: [{ category: 'ambulant' }] },
      }),
    );
    expect(result.eligibleAmount).toBe(120);
    expect(result.byCategory[0]?.cappedBy).toBeNull();
    expect(result.byCategory[0]?.appliedPct).toBe(100);
  });
});

describe('computeErstattung — Summengrenzen (limits)', () => {
  it('caps the KFO example at the per-treatment limit of 3000 €', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 5000 }],
        benefits: KFO_BENEFITS,
        invoiceDate: '2030-06-01',
        birthDate: '2020-01-01',
      }),
    );
    // tiers: 500 + 4500 × 70 % = 3650, then capped to the behandlung limit 3000.
    expect(result.eligibleAmount).toBe(3000);
    expect(result.byCategory[0]?.cappedBy).toBe('limit');
  });

  it('subtracts prior claims from a per-year limit', () => {
    const benefits: IncludedBenefits = {
      benefits: [{ category: 'heilmittel', limits: [{ scope: 'jahr', max_amount: 600 }] }],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'heilmittel', chargedAmount: 500 }],
        benefits,
        priorClaims: { jahr: { 2030: { heilmittel: 400 } } },
      }),
    );
    // 600 annual limit − 400 already used = 200 left.
    expect(result.eligibleAmount).toBe(200);
    expect(result.byCategory[0]?.cappedBy).toBe('limit');
    expect(result.byCategory[0]?.note).toContain('400 € bereits verbraucht');
  });

  it('reads each limit scope from its own prior-claims window', () => {
    // Same category, two caps: the yearly one has 500 € left, the lifelong one 100 €.
    const benefits: IncludedBenefits = {
      benefits: [
        {
          category: 'heilmittel',
          limits: [
            { scope: 'jahr', max_amount: 600 },
            { scope: 'lebenslang', max_amount: 5000 },
          ],
        },
      ],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'heilmittel', chargedAmount: 500 }],
        benefits,
        priorClaims: { jahr: { 2030: { heilmittel: 100 } }, lebenslang: { heilmittel: 4900 } },
      }),
    );
    // The lifelong window is the binding one: 5000 − 4900 = 100.
    expect(result.eligibleAmount).toBe(100);
    expect(result.byCategory[0]?.cappedBy).toBe('limit');
  });

  it('leaves a per-treatment limit untouched by prior claims', () => {
    const benefits: IncludedBenefits = {
      benefits: [{ category: 'heilmittel', limits: [{ scope: 'behandlung', max_amount: 600 }] }],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'heilmittel', chargedAmount: 900 }],
        benefits,
        priorClaims: { jahr: { 2030: { heilmittel: 400 } }, lebenslang: { heilmittel: 400 } },
      }),
    );
    // A behandlung cap applies per case — earlier invoices do not consume it.
    expect(result.eligibleAmount).toBe(600);
    expect(result.byCategory[0]?.note).toContain('je Behandlung');
  });

  it('never turns a fully-used limit into a negative amount', () => {
    const benefits: IncludedBenefits = {
      benefits: [{ category: 'hilfsmittel', limits: [{ scope: 'jahr', max_amount: 300 }] }],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'hilfsmittel', chargedAmount: 250 }],
        benefits,
        priorClaims: { jahr: { 2030: { hilfsmittel: 400 } } },
      }),
    );
    expect(result.eligibleAmount).toBe(0);
    expect(result.byPosition[0]?.eligible_amount).toBe(0);
    expect(result.byCategory[0]?.note).toContain('Nicht erstattungsfähig');
  });

  it('applies an age-bound limit only inside the age range', () => {
    const benefits: IncludedBenefits = {
      benefits: [
        {
          category: 'kieferorthopaedie',
          limits: [{ scope: 'behandlung', max_amount: 500, age_max: 12 }],
        },
      ],
    };
    const within = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 800 }],
        benefits,
        birthDate: '2020-01-01',
      }),
    );
    expect(within.eligibleAmount).toBe(500);
    expect(within.byCategory[0]?.cappedBy).toBe('limit');

    const above = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 800 }],
        benefits,
        birthDate: '2000-01-01',
      }),
    );
    // Patient out of the age range → the limit does not apply.
    expect(above.eligibleAmount).toBe(800);
    expect(above.byCategory[0]?.cappedBy).toBeNull();
  });

  it('skips an age-bound limit when the patient age is unknown', () => {
    const benefits: IncludedBenefits = {
      benefits: [
        {
          category: 'kieferorthopaedie',
          limits: [{ scope: 'behandlung', max_amount: 500, age_max: 12 }],
        },
      ],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 800 }],
        benefits,
      }),
    );
    expect(result.eligibleAmount).toBe(800);
    expect(result.byCategory[0]?.note).toContain('Alter unbekannt');
  });
});

describe('computeErstattung — Aufbaujahres-Staffel (annual_staffel)', () => {
  const ZAHN_BENEFITS: IncludedBenefits = {
    benefits: [
      {
        category: 'zahnersatz',
        tiers: [{ up_to: null, pct: 80 }],
        annual_staffel: [
          { policy_year: 1, cumulative_cap: 1000 },
          { policy_year: 2, cumulative_cap: 2000 },
          { policy_year: 4, cumulative_cap: null },
        ],
      },
    ],
  };

  it('caps at the first policy year cumulative limit', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'zahnersatz', chargedAmount: 2000 }],
        benefits: ZAHN_BENEFITS,
        invoiceDate: '2024-06-01', // policy year 1
        coverageStart: '2024-01-01',
      }),
    );
    // tiers 80 % → 1600, capped to the year-1 cumulative limit 1000.
    expect(result.eligibleAmount).toBe(1000);
    expect(result.byCategory[0]?.cappedBy).toBe('annual_staffel');
  });

  it('accounts for prior claims in the cumulative cap', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'zahnersatz', chargedAmount: 2000 }],
        benefits: ZAHN_BENEFITS,
        invoiceDate: '2024-06-01',
        coverageStart: '2024-01-01',
        priorClaims: { annual_staffel: { zahnersatz: 800 } },
      }),
    );
    // 1000 cap − 800 already used = 200 left.
    expect(result.eligibleAmount).toBe(200);
    expect(result.byCategory[0]?.note).toContain('800 € bereits verbraucht');
  });

  it('ignores the jahr window for the cumulative cap', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'zahnersatz', chargedAmount: 2000 }],
        benefits: ZAHN_BENEFITS,
        invoiceDate: '2024-06-01',
        coverageStart: '2024-01-01',
        // The Zahnstaffel accumulates since the coverage start, not per Leistungsjahr.
        priorClaims: { jahr: { 2030: { zahnersatz: 800 } }, annual_staffel: {} },
      }),
    );
    expect(result.eligibleAmount).toBe(1000);
  });

  it('counts policy years from the coverage anniversary, not the calendar year', () => {
    // Coverage starts mid-year: an invoice the following January is still inside
    // the first policy year (only ~7 months of cover), so the year-1 cap applies.
    const result = computeErstattung(
      input({
        positions: [{ category: 'zahnersatz', chargedAmount: 2000 }],
        benefits: ZAHN_BENEFITS,
        invoiceDate: '2025-01-15', // 7 months after coverage start → policy year 1
        coverageStart: '2024-06-01',
      }),
    );
    // Still policy year 1 → capped to 1000, not the year-2 limit of 2000.
    expect(result.eligibleAmount).toBe(1000);
    expect(result.byCategory[0]?.cappedBy).toBe('annual_staffel');
  });

  it('is unlimited once the staffel reaches its open-ended year', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'zahnersatz', chargedAmount: 2000 }],
        benefits: ZAHN_BENEFITS,
        invoiceDate: '2027-06-01', // policy year 4 → cumulative_cap null
        coverageStart: '2024-01-01',
      }),
    );
    // No annual cap → only the 80 % tier applies.
    expect(result.eligibleAmount).toBe(1600);
    expect(result.byCategory[0]?.cappedBy).toBe('tier');
  });
});

describe('computeErstattung — Wartezeit & Beihilfe', () => {
  it('excludes invoices inside the waiting period', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 1000 }],
        benefits: KFO_BENEFITS,
        coverageStart: '2024-01-01',
        invoiceDate: '2024-06-01', // < 2024-01-01 + 8 months
        birthDate: '2020-01-01',
      }),
    );
    expect(result.eligibleAmount).toBe(0);
    expect(result.byCategory[0]?.cappedBy).toBe('waiting_period');
  });

  it('reimburses only the residual quota for a Beihilfe tariff', () => {
    const benefits: IncludedBenefits = {
      benefits: [{ category: 'ambulant', beihilfe_satz: 50, tiers: [{ up_to: null, pct: 100 }] }],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'ambulant', chargedAmount: 100 }],
        benefits,
      }),
    );
    expect(result.eligibleAmount).toBe(50);
    expect(result.byCategory[0]?.appliedPct).toBe(50);
    expect(result.byCategory[0]?.cappedBy).toBe('beihilfe');
    expect(result.byCategory[0]?.note).toContain('Beihilfe-Restquote 50 %');
  });

  it('lets a later limit override the Beihilfe cappedBy (last binding rule wins)', () => {
    const benefits: IncludedBenefits = {
      benefits: [
        {
          category: 'ambulant',
          beihilfe_satz: 50,
          tiers: [{ up_to: null, pct: 100 }],
          limits: [{ scope: 'behandlung', max_amount: 30 }],
        },
      ],
    };
    const result = computeErstattung(
      input({
        positions: [{ category: 'ambulant', chargedAmount: 100 }],
        benefits,
      }),
    );
    // 100 → 50 (Beihilfe) → capped at 30 (limit); the limit is the last binder.
    expect(result.eligibleAmount).toBe(30);
    expect(result.byCategory[0]?.cappedBy).toBe('limit');
  });
});

describe('computeErstattung — grouping & totals', () => {
  it('groups positions by category and sums to eligibleAmount', () => {
    const benefits: IncludedBenefits = {
      benefits: [
        { category: 'ambulant', tiers: [{ up_to: null, pct: 100 }] },
        { category: 'zahnersatz', tiers: [{ up_to: null, pct: 80 }] },
      ],
    };
    const result = computeErstattung(
      input({
        positions: [
          { category: 'ambulant', chargedAmount: 60 },
          { category: 'ambulant', chargedAmount: 40 },
          { category: 'zahnersatz', chargedAmount: 200 },
        ],
        benefits,
      }),
    );
    const ambulant = result.byCategory.find((c) => c.category === 'ambulant');
    const zahn = result.byCategory.find((c) => c.category === 'zahnersatz');
    expect(ambulant?.chargedAmount).toBe(100);
    expect(ambulant?.eligibleAmount).toBe(100);
    expect(zahn?.eligibleAmount).toBe(160);
    expect(result.eligibleAmount).toBe(260);
    // The breakdown sums to the total.
    const sum = result.byCategory.reduce((s, c) => s + c.eligibleAmount, 0);
    expect(sum).toBe(result.eligibleAmount);
  });

  it('reimburses nothing for a category without a tariff rule', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'hilfsmittel', chargedAmount: 300 }],
        benefits: { benefits: [{ category: 'ambulant', tiers: [{ up_to: null, pct: 100 }] }] },
      }),
    );
    expect(result.eligibleAmount).toBe(0);
    expect(result.byCategory[0]?.note).toContain('keine Tarifregel');
  });
});

describe('computeErstattung — benefit areas the tariff does not cover', () => {
  // The way a generally non-reimbursable invoice is recorded: its positions carry a
  // benefit_category the tariff has no rule for (a Sanitätshaus-Rechnung under
  // `hilfsmittel` in a tariff that does not cover them), so they contribute 0 €
  // and stay out of R_Y / Selbstbehalt / Günstigerprüfung while the cost is recorded.
  it('yields 0 € per position and names the uncovered area', () => {
    const result = computeErstattung(
      input({
        positions: [
          { category: 'hilfsmittel', chargedAmount: 189.9 },
          { category: 'hilfsmittel', chargedAmount: 110.1 },
        ],
        benefits: { benefits: [{ category: 'ambulant', tiers: [{ up_to: null, pct: 100 }] }] },
      }),
    );
    expect(result.eligibleAmount).toBe(0);
    expect(result.byPosition.map((p) => p.eligible_amount)).toEqual([0, 0]);
    expect(result.byCategory[0]).toMatchObject({
      category: 'hilfsmittel',
      chargedAmount: 300,
      eligibleAmount: 0,
      appliedPct: 0,
    });
    expect(result.byCategory[0]?.note).toBe(
      'Nicht erstattungsfähig (keine Tarifregel für „Hilfsmittel").',
    );
  });

  it('states the verdict plainly for an explicit 0 % tier, not just the tier rule', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'hilfsmittel', chargedAmount: 300 }],
        benefits: { benefits: [{ category: 'hilfsmittel', tiers: [{ up_to: null, pct: 0 }] }] },
      }),
    );
    expect(result.eligibleAmount).toBe(0);
    expect(result.byCategory[0]?.note).toBe(
      'Nicht erstattungsfähig (gestaffelt nach Schwellenwerten).',
    );
    expect(result.byCategory[0]?.cappedBy).toBe('tier');
  });

  it('leaves covered positions on the same invoice untouched', () => {
    const result = computeErstattung(
      input({
        positions: [
          { category: 'ambulant', chargedAmount: 100 },
          { category: 'hilfsmittel', chargedAmount: 300 },
        ],
        benefits: { benefits: [{ category: 'ambulant', tiers: [{ up_to: null, pct: 80 }] }] },
      }),
    );
    expect(result.eligibleAmount).toBe(80);
    expect(result.byPosition.map((p) => p.eligible_amount)).toEqual([80, 0]);
  });

  it('runs a non-fee-schedule position through the tariff pipeline like any other (#251)', () => {
    // §9-GOZ Material-/Laborkosten with a derived kieferorthopaedie category: the KFO
    // tier/limit/Wartezeit pipeline applies — there is no flat-100 % shortcut for any
    // category any more.
    const result = computeErstattung(
      input({
        positions: [{ category: 'kieferorthopaedie', chargedAmount: 1001.91 }],
        benefits: KFO_BENEFITS,
        invoiceDate: '2030-06-01',
        birthDate: '2020-01-01',
      }),
    );
    // 500 × 100 % + 501.91 × 70 % = 851.34 (nicht 1001.91 pauschal)
    expect(result.eligibleAmount).toBe(851.34);
    expect(result.byCategory[0]).toMatchObject({
      category: 'kieferorthopaedie',
      cappedBy: 'tier',
    });
  });
});

describe('computeErstattung — Cent-Verteilung auf Positionen (#409)', () => {
  it('keeps Σ byPosition equal to the category amount in a capped category', () => {
    const result = computeErstattung(
      input({
        positions: [
          { category: 'heilmittel', chargedAmount: 100 },
          { category: 'heilmittel', chargedAmount: 100 },
          { category: 'heilmittel', chargedAmount: 100 },
        ],
        benefits: {
          benefits: [
            {
              category: 'heilmittel',
              tiers: [{ up_to: null, pct: 100 }],
              limits: [{ scope: 'jahr', max_amount: 100 }],
            },
          ],
        },
      }),
    );
    // 300 € charged, capped to 100 € → 3 × 33,33… : the residual cent must not be lost.
    expect(result.byCategory[0]?.eligibleAmount).toBe(100);
    expect(result.byPosition.map((p) => p.eligible_amount)).toEqual([33.34, 33.33, 33.33]);
    const positionSum = result.byPosition.reduce((s, p) => s + p.eligible_amount, 0);
    expect(Math.round(positionSum * 100) / 100).toBe(result.eligibleAmount);
  });

  it('skips waiting-period positions when distributing the residual', () => {
    const result = computeErstattung(
      input({
        positions: [
          { category: 'kieferorthopaedie', chargedAmount: 1000, treatmentDate: '2030-06-01' },
          { category: 'kieferorthopaedie', chargedAmount: 1000, treatmentDate: '2030-06-02' },
          { category: 'kieferorthopaedie', chargedAmount: 1000, treatmentDate: '2024-03-01' },
        ],
        benefits: KFO_BENEFITS,
        coverageStart: '2024-01-01',
        invoiceDate: '2030-06-01',
        birthDate: '2020-01-01',
      }),
    );
    // Third position inside the 8-month Wartezeit, so only 2000 € run through the tiers:
    // 500 × 100 % + 1500 × 70 % = 1550, split evenly, nothing leaking onto the blocked one.
    expect(result.byCategory[0]?.eligibleAmount).toBe(1550);
    expect(result.byPosition.map((p) => p.eligible_amount)).toEqual([775, 775, 0]);
  });
});

describe('computeErstattung — das Behandlungsdatum entscheidet (#639, #391)', () => {
  const kfo = (chargedAmount: number, treatmentDate: string) => ({
    category: 'kieferorthopaedie' as const,
    chargedAmount,
    treatmentDate,
  });
  const amounts = (over: Partial<ErstattungInput>) => {
    const result = computeErstattung(input(over));
    return { ...result.byCategory[0]!, parts: result.byPosition.map((p) => p.eligible_amount) };
  };
  const underAge: IncludedBenefits = {
    benefits: [
      {
        category: 'kieferorthopaedie',
        limits: [{ scope: 'behandlung', max_amount: 500, age_max: 17 }],
      },
    ],
  };

  it('takes the age at treatment, not at invoicing', () => {
    // 18th birthday 2026-03-10, between treatment and invoice.
    const result = amounts({
      positions: [kfo(800, '2026-03-05')],
      benefits: underAge,
      invoiceDate: '2026-03-20',
      birthDate: '2008-03-10',
    });
    expect(result.eligibleAmount).toBe(500);
    expect(result.cappedBy).toBe('limit');
  });

  it('caps only the positions inside the age range', () => {
    const result = amounts({
      positions: [kfo(800, '2026-03-05'), kfo(300, '2026-03-15')],
      benefits: underAge,
      invoiceDate: '2026-03-20',
      birthDate: '2008-03-10',
    });
    expect(result.eligibleAmount).toBe(800);
    expect(result.parts).toEqual([500, 300]);
  });

  it('falls back to the invoice date for an undated position', () => {
    const result = amounts({
      positions: [{ category: 'kieferorthopaedie', chargedAmount: 800 }],
      benefits: underAge,
      invoiceDate: '2026-03-20',
      birthDate: '2008-03-10',
    });
    expect(result.eligibleAmount).toBe(800);
  });

  it('skips an age-bound limit for a birth date after the treatment', () => {
    const result = amounts({
      positions: [kfo(800, '2026-03-05')],
      benefits: underAge,
      birthDate: '2030-01-01',
    });
    expect(result.eligibleAmount).toBe(800);
    expect(result.note).toContain('Alter unbekannt');
  });

  const yearly: IncludedBenefits = {
    benefits: [{ category: 'kieferorthopaedie', limits: [{ scope: 'jahr', max_amount: 500 }] }],
  };

  it('measures each Leistungsjahr against its own yearly limit', () => {
    const result = amounts({
      positions: [kfo(400, '2025-12-28'), kfo(400, '2026-01-04')],
      benefits: yearly,
    });
    expect(result.eligibleAmount).toBe(800);
    expect(result.cappedBy).toBeNull();
  });

  it('uses up the prior claims of the matching year only and names the year', () => {
    const result = amounts({
      positions: [kfo(400, '2025-12-28'), kfo(400, '2026-01-04')],
      benefits: yearly,
      priorClaims: { jahr: { 2025: { kieferorthopaedie: 450 } } },
    });
    expect(result.eligibleAmount).toBe(450);
    expect(result.parts).toEqual([50, 400]);
    expect(result.note).toContain(
      'gedeckelt auf 50 € (500 € pro Leistungsjahr 2025, davon 450 € bereits verbraucht)',
    );
  });

  it('keeps tiers and case limits on the whole invoice across the year change', () => {
    const result = amounts({
      positions: [kfo(500, '2025-12-28'), kfo(500, '2026-01-04')],
      benefits: {
        benefits: [
          {
            category: 'kieferorthopaedie',
            tiers: [
              { up_to: 500, pct: 100 },
              { up_to: null, pct: 60 },
            ],
            limits: [{ scope: 'behandlung', max_amount: 700 }],
          },
        ],
      },
    });
    // 500 + 300 = 800, then one case limit for both years.
    expect(result.eligibleAmount).toBe(700);
    expect(result.parts).toEqual([350, 350]);
  });

  const staffel: IncludedBenefits = {
    benefits: [
      {
        category: 'kieferorthopaedie',
        annual_staffel: [
          { policy_year: 1, cumulative_cap: 1000 },
          { policy_year: 2, cumulative_cap: 2000 },
        ],
      },
    ],
  };

  it('takes the policy year at treatment, not at invoicing', () => {
    const result = amounts({
      positions: [kfo(1500, '2025-06-20')],
      benefits: staffel,
      coverageStart: '2024-07-01',
      invoiceDate: '2025-07-10',
    });
    expect(result.eligibleAmount).toBe(1000);
    expect(result.note).toContain('Aufbaujahr 1');
  });

  it('counts an earlier policy year of the same invoice towards the cumulative cap', () => {
    const result = amounts({
      positions: [kfo(1500, '2025-07-05'), kfo(1500, '2025-06-20')],
      benefits: staffel,
      coverageStart: '2024-07-01',
      invoiceDate: '2025-07-10',
    });
    // Year 1: 1000 of 1500. Year 2: 2000 cumulative − 1000 = 1000 of 1500.
    expect(result.eligibleAmount).toBe(2000);
    expect(result.parts).toEqual([1000, 1000]);
  });

  it('reimburses nothing once other invoices used up more than the limit', () => {
    const result = amounts({
      positions: [kfo(400, '2026-01-04')],
      benefits: yearly,
      priorClaims: { jahr: { 2026: { kieferorthopaedie: 600 } } },
    });
    expect(result.eligibleAmount).toBe(0);
    expect(result.note).toContain('gedeckelt auf 0 €');
  });
});

describe('computeErstattung — Baustein added later (laterStarts)', () => {
  const later = (treatmentDate: string, benefit: object = {}) =>
    computeErstattung(
      input({
        positions: [
          { category: 'zahnersatz', chargedAmount: 800, treatmentDate },
          { category: 'ambulant', chargedAmount: 100, treatmentDate },
        ],
        benefits: { benefits: [{ category: 'zahnersatz', ...benefit }, { category: 'ambulant' }] },
        coverageStart: '2020-01-01',
        laterStarts: { zahnersatz: '2026-01-01' },
      }),
    ).byPosition.map((row) => row.eligible_amount);

  it('covers its areas only from its own start, the others as before', () => {
    expect(later('2025-12-31')).toEqual([0, 100]);
    expect(later('2026-01-01')).toEqual([800, 100]);
  });

  it('counts the waiting period and the Aufbaujahre from its own start', () => {
    expect(later('2026-05-01', { waiting_period_months: 8 })).toEqual([0, 100]);
    expect(later('2026-09-01', { waiting_period_months: 8 })).toEqual([800, 100]);
    const annual_staffel = [
      { policy_year: 1, cumulative_cap: 500 },
      { policy_year: 2, cumulative_cap: null },
    ];
    expect(later('2026-12-31', { annual_staffel })).toEqual([500, 100]);
    expect(later('2027-01-01', { annual_staffel })).toEqual([800, 100]);
  });

  it('names the reason, which is not a waiting period', () => {
    const result = computeErstattung(
      input({
        positions: [{ category: 'zahnersatz', chargedAmount: 80, treatmentDate: '2025-01-01' }],
        benefits: { benefits: [{ category: 'zahnersatz' }] },
        laterStarts: { zahnersatz: '2026-01-01' },
      }),
    );
    expect(result.byCategory[0]?.note).toBe('Nicht erstattungsfähig (vor Beginn des Bausteins).');
  });
});

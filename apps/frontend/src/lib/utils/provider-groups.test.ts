// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { Invoice } from '@selbstbehalt/shared';
import { invoice, provider } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import { groupByProvider } from './provider-groups.js';

const PARK = provider({ id: 'park', name: 'Klinik am Park', provider_type: 'krankenhaus' });
const SEIDEL = provider({ id: 'seidel', name: 'Dr. Seidel', provider_type: null });
const UNUSED = provider({ id: 'unused', name: 'Apotheke am Markt', invoice_count: 0 });

const billed = (provider_id: string | null, invoice_date: string, total_amount: number) => ({
  ...invoice({ provider_id, invoice_date, total_amount } as Partial<Invoice>),
  positions: [],
});
const INVOICES = [
  billed('seidel', '2026-02-01', 40.1),
  billed('park', '2026-03-01', 500),
  billed('seidel', '2026-05-01', 30.2),
  billed('seidel', '2025-05-01', 10),
  billed(null, '2026-06-01', 7),
];
const everything = { matches: () => true, includeUnused: true };

describe('groupByProvider', () => {
  it('sums up per practice, the one billed last first and unused ones at the end', () => {
    expect(groupByProvider([PARK, UNUSED, SEIDEL], INVOICES, everything)).toEqual([
      {
        provider: { id: 'seidel', name: 'Dr. Seidel', provider_type: null },
        count: 3,
        total: 80.3,
        latest: '2026-05-01',
      },
      {
        provider: { id: 'park', name: 'Klinik am Park', provider_type: 'krankenhaus' },
        count: 1,
        total: 500,
        latest: '2026-03-01',
      },
      {
        provider: { id: 'unused', name: 'Apotheke am Markt', provider_type: 'arzt' },
        count: 0,
        total: 0,
        latest: null,
      },
    ]);
  });

  it('leaves out practices the filter has no invoice for', () => {
    const groups = groupByProvider([PARK, UNUSED, SEIDEL], INVOICES, {
      matches: (i) => i.invoice_date.startsWith('2025'),
      includeUnused: false,
    });
    expect(groups).toMatchObject([{ provider: { id: 'seidel' }, count: 1, total: 10 }]);
  });

  it('sorts by name what was billed on the same day', () => {
    const invoices = [billed('park', '2026-03-01', 1), billed('seidel', '2026-03-01', 1)];
    const names = groupByProvider([PARK, SEIDEL], invoices, everything).map(
      ({ provider: { name } }) => name,
    );
    expect(names).toEqual(['Dr. Seidel', 'Klinik am Park']);
  });
});

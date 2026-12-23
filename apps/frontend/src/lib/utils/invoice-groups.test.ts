// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type {
  InsuredPerson,
  InvoicePosition,
  InvoiceStatus,
  InvoiceWithPositions,
} from '@selbstbehalt/shared';
import { invoiceStatus, STEIGERUNG_FLAG_REASON } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  groupInvoices,
  invoiceMatcher,
  invoiceYears,
  isFiltered,
  listPersons,
  NO_FILTER,
  type InvoiceFilter,
} from './invoice-groups';
import { createRadarLookup } from './today-tasks';

const ASOF = '2026-06-10';
const DUE = { leadDays: 7, termDays: 30, asOf: ASOF };

const position = (over: Partial<InvoicePosition> = {}): InvoicePosition =>
  ({
    id: 'pos',
    invoice_id: 'inv',
    goae_number: '1',
    goae_category: 'GOÄ',
    treatment_date: '2026-05-20',
    charged_amount: 100,
    eligible_amount: 100,
    refund_amount: null,
    is_valid: true,
    flag_reason: null,
    ...over,
  }) as InvoicePosition;

type InvoiceOver = Omit<Partial<InvoiceWithPositions>, 'status'> & {
  status?: Partial<InvoiceStatus>;
};

function invoice(id: string, { status, ...over }: InvoiceOver = {}): InvoiceWithPositions {
  return {
    id,
    created_at: '2026-06-01T10:00:00Z',
    insured_person_id: 'ip-anna',
    invoice_date: '2026-06-01',
    payment_due_date: '2026-07-01',
    invoice_number: null,
    provider_id: `prov-${id}`,
    provider_name: `Praxis ${id}`,
    billing_service_id: null,
    provider_type: 'arzt',
    total_amount: 100,
    eligible_amount: 100,
    self_paid_amount: 100,
    file_path: null,
    ocr_raw: null,
    notes: null,
    positions: [position()],
    ...over,
    status: invoiceStatus({ review: 'geprüft', ...status }),
  };
}

const paid = { payment: 'bezahlt', paid_on: '2026-06-05' } as const;
const flagged = [position({ is_valid: false, flag_reason: STEIGERUNG_FLAG_REASON })];

const person = (over: Partial<InsuredPerson> = {}): InsuredPerson =>
  ({
    id: 'ip-anna',
    person_id: 'p-anna',
    person_name: 'Anna Muster',
    self_retention: 300,
    monthly_premium: 400,
    bre_structure: null,
    ...over,
  }) as InsuredPerson;

function groups(
  invoices: InvoiceWithPositions[],
  {
    persons = [person()],
    matches,
  }: { persons?: InsuredPerson[]; matches?: (i: InvoiceWithPositions) => boolean } = {},
) {
  const radarOf = createRadarLookup(persons, invoices, {
    discountRate: 0.03,
    claimFreeProbability: 1,
    asOf: ASOF,
  });
  return groupInvoices(invoices, DUE, radarOf, matches);
}

/** Section and second line of a single invoice. */
function placed(inv: InvoiceWithPositions, persons?: InsuredPerson[]) {
  const [group, ...others] = groups([inv], persons ? { persons } : {});
  expect(others).toHaveLength(0);
  expect(group?.entries).toHaveLength(1);
  return { key: group?.key, note: group?.entries[0]?.note };
}

describe('groupInvoices', () => {
  it.each([
    ['unchecked', { status: { review: 'neu' } }, 'Noch nicht geprüft', 'muted'],
    [
      'unchecked with a finding',
      { status: { review: 'neu' }, positions: flagged },
      'Prüfen, 1 Auffälligkeit',
      'warning',
    ],
    ['flagged', { positions: flagged }, 'Klären, 1 Auffälligkeit', 'warning'],
    ['due later', {}, 'Bezahlen, fällig am 01.07.2026', 'muted'],
    ['overdue', { payment_due_date: '2026-06-08' }, 'Bezahlen, seit 2 Tagen fällig', 'danger'],
    [
      'an answer that is missing past the Zahlungsziel',
      {
        payment_due_date: '2026-06-08',
        status: { clarification: 'in_klärung', asked_on: '2026-06-02' },
      },
      'Nachhaken, Antwort der Praxis steht aus, seit 2 Tagen fällig',
      'danger',
    ],
  ] as [string, InvoiceOver, string, string][])(
    'lists an invoice under "Zu tun": %s',
    (_, over, text, tone) => {
      expect(placed(invoice('a', over))).toEqual({ key: 'zu_tun', note: { text, tone } });
    },
  );

  it('names the submission once, whatever the reason for it is', () => {
    const worthIt = invoice('a', { status: paid, positions: [position({ eligible_amount: 500 })] });
    expect(placed(worthIt).note).toEqual({ text: 'Einreichen lohnt sich', tone: 'positive' });

    const settled = invoice('b', {
      status: { ...paid, submission: 'erstattet' },
      positions: [position({ eligible_amount: 400, refund_amount: 400 })],
    });
    const [todo] = groups([settled, invoice('c', { status: paid })]);
    expect(todo?.entries.map((entry) => entry.note?.text)).toEqual([
      'Einreichen, Selbstbehalt schon aufgebraucht',
    ]);
  });

  it('lists what somebody else has to do next under "Läuft gerade"', () => {
    expect(placed(invoice('a', { status: { ...paid, submission: 'eingereicht' } }))).toEqual({
      key: 'laeuft',
      note: { text: 'Abrechnung offen', tone: 'muted' },
    });
    expect(
      placed(invoice('b', { status: { clarification: 'in_klärung', asked_on: '2026-06-02' } })),
    ).toEqual({ key: 'laeuft', note: { text: 'Praxis gefragt am 02.06.2026', tone: 'muted' } });
  });

  it('keeps a paid invoice apart while submitting does not pay off', () => {
    expect(placed(invoice('a', { status: paid, invoice_number: 'K-1' }))).toEqual({
      key: 'nicht_eingereicht',
      note: { text: 'Nr. K-1', tone: 'muted' },
    });
    expect(placed(invoice('b', { status: paid })).note).toBeNull();
  });

  it('does not decide about submitting when the tariff did not load', () => {
    const inv = invoice('a', { status: paid, positions: [position({ eligible_amount: 5000 })] });
    expect(placed(inv, []).key).toBe('nicht_eingereicht');
  });

  it('closes settled invoices and those the tariff reimburses nothing for', () => {
    const settled = { ...paid, submission: 'erstattet' } as const;
    expect(placed(invoice('a', { status: settled, invoice_number: '7' }))).toEqual({
      key: 'abgeschlossen',
      note: { text: 'Erstattet · Nr. 7', tone: 'muted' },
    });
    const nothing = invoice('b', {
      status: paid,
      eligible_amount: 0,
      positions: [position({ eligible_amount: 0 })],
    });
    expect(placed(nothing)).toEqual({
      key: 'abgeschlossen',
      note: { text: 'Nicht erstattungsfähig', tone: 'muted' },
    });
  });

  it('orders the sections, sums them up and puts the newest finished invoice first', () => {
    const result = groups([
      invoice('old', {
        status: paid,
        positions: [],
        invoice_date: '2025-02-01',
        total_amount: 0.1,
      }),
      invoice('new', {
        status: paid,
        positions: [],
        invoice_date: '2026-02-01',
        total_amount: 0.2,
      }),
      invoice('z', { status: paid, positions: [], invoice_date: '2025-02-01', total_amount: 1 }),
      invoice('open', { total_amount: 50 }),
    ]);
    expect(result.map((g) => [g.key, g.entries.map((e) => e.invoice.id), g.total])).toEqual([
      ['zu_tun', ['open'], 50],
      ['nicht_eingereicht', ['new', 'old', 'z'], 1.3],
    ]);
  });

  it('decides on all invoices even when it shows only some', () => {
    const a = invoice('a', { status: paid, positions: [position({ eligible_amount: 200 })] });
    const b = invoice('b', { status: paid, positions: [position({ eligible_amount: 200 })] });
    // Alone, 200 € stay below the Selbstbehalt of 300 €; together they exceed it.
    expect(groups([a]).map((g) => g.key)).toEqual(['nicht_eingereicht']);
    const [only, ...others] = groups([a, b], { matches: (inv) => inv.id === 'a' });
    expect(others).toHaveLength(0);
    expect(only?.key).toBe('zu_tun');
    expect(only?.entries.map((entry) => entry.invoice.id)).toEqual(['a']);
    expect(only?.total).toBe(100);
  });
});

describe('invoiceMatcher', () => {
  const persons = [
    person(),
    person({ id: 'ip-anna-2' }),
    person({ id: 'ip-ben', person_id: 'p-ben', person_name: 'Ben Muster' }),
  ];
  const invoices = [
    invoice('a', { invoice_number: 'R-2026-1', provider_type: 'zahnarzt' }),
    invoice('b', { insured_person_id: 'ip-anna-2', invoice_date: '2025-12-30' }),
    invoice('c', {
      insured_person_id: 'ip-ben',
      provider_type: null,
      payee_name: 'Muster-Abrechnung GmbH',
      billing_service_id: 'bill-1',
    }),
  ];
  const found = (filter: Partial<InvoiceFilter>) =>
    invoices.filter(invoiceMatcher({ ...NO_FILTER, ...filter }, persons)).map((inv) => inv.id);

  it('lets everything through without a filter', () => {
    expect(found({})).toEqual(['a', 'b', 'c']);
    expect(found({ query: '  ' })).toEqual(['a', 'b', 'c']);
  });

  it('finds a person across all their contracts', () => {
    expect(found({ personId: 'p-anna' })).toEqual(['a', 'b']);
  });

  it('finds the invoices of one practice', () => {
    expect(found({ providerId: 'prov-b' })).toEqual(['b']);
  });

  it('finds the invoices to be paid to one billing service', () => {
    expect(found({ billingServiceId: 'bill-1' })).toEqual(['c']);
  });

  it('goes by the invoice date, not by the treatment date', () => {
    expect(found({ year: 2025 })).toEqual(['b']);
  });

  it('searches practice, kind of practice, payee and invoice number', () => {
    expect(found({ query: 'PRAXIS C' })).toEqual(['c']);
    expect(found({ query: 'zahnarzt' })).toEqual(['a']);
    expect(found({ query: 'muster-abr' })).toEqual(['c']);
    expect(found({ query: 'r-2026' })).toEqual(['a']);
    expect(found({ query: 'gibt es nicht' })).toEqual([]);
  });

  it('combines the criteria', () => {
    expect(found({ personId: 'p-anna', year: 2026, query: 'praxis' })).toEqual(['a']);
  });
});

describe('isFiltered', () => {
  it('ignores a query of blanks', () => {
    expect(isFiltered(NO_FILTER)).toBe(false);
    expect(isFiltered({ ...NO_FILTER, query: ' ' })).toBe(false);
    expect(isFiltered({ ...NO_FILTER, query: 'x' })).toBe(true);
    expect(isFiltered({ ...NO_FILTER, year: 2026 })).toBe(true);
    expect(isFiltered({ ...NO_FILTER, personId: 'p' })).toBe(true);
    expect(isFiltered({ ...NO_FILTER, billingServiceId: 'b' })).toBe(true);
  });
});

describe('invoiceYears', () => {
  it('lists each year once, latest first', () => {
    expect(
      invoiceYears([
        invoice('a', { invoice_date: '2024-01-01' }),
        invoice('b', { invoice_date: '2026-12-31' }),
        invoice('c', { invoice_date: '2024-07-01' }),
      ]),
    ).toEqual([2026, 2024]);
  });
});

describe('listPersons', () => {
  const named = (...names: string[]) =>
    listPersons(
      names.map((name, i) => person({ id: `ip-${i}`, person_id: `p-${i}`, person_name: name })),
    );

  it('shortens to first names as long as they tell the household apart', () => {
    expect(named('Mia Muster', 'Anna Muster')).toEqual([
      { id: 'p-1', name: 'Anna Muster', shortName: 'Anna', initials: 'A' },
      { id: 'p-0', name: 'Mia Muster', shortName: 'Mia', initials: 'M' },
    ]);
  });

  it('uses two letters when one would be ambiguous', () => {
    expect(named('Anna Muster', 'Alex Muster').map((p) => p.initials)).toEqual(['Al', 'An']);
  });

  it('keeps the full name for equal first names and for "Muster, Anna"', () => {
    expect(named('Anna Muster', 'Anna Berg').map((p) => p.shortName)).toEqual([
      'Anna Berg',
      'Anna Muster',
    ]);
    expect(named('Muster, Anna', 'Berg, Ben').map((p) => p.shortName)).toEqual([
      'Berg, Ben',
      'Muster, Anna',
    ]);
  });

  it('lists a person with two contracts once', () => {
    expect(listPersons([person(), person({ id: 'ip-anna-2' })])).toHaveLength(1);
  });
});

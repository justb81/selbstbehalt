// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  breLadder,
  insuredPerson as baseInsured,
  invoice as baseInvoice,
  position,
  premium,
} from '@selbstbehalt/shared/testing';
import type { InsuredPerson, InvoiceStatus, InvoiceWithPositions } from '@selbstbehalt/shared';

import { submissionVerdict, submittableSiblings } from './submission-verdict';
import { createRadarLookup, radarForInvoice } from './today-tasks';

const RADAR = { discountRate: 0.03, claimFreeProbability: 1, asOf: '2026-06-10' };

/** A checked invoice whose `amount` the tariff reimburses in full. */
function invoice(
  id: string,
  amount: number | null,
  status: Partial<InvoiceStatus> = {},
  treatment_date = '2026-05-20',
): InvoiceWithPositions {
  return {
    ...baseInvoice({
      id,
      invoice_date: treatment_date,
      eligible_amount: amount,
      status: { review: 'geprüft', ...status },
    }),
    positions: [
      position({
        id: `pos-${id}`,
        treatment_date,
        charged_amount: amount ?? 100,
        eligible_amount: amount,
        refund_amount: status.submission === 'erstattet' ? amount : null,
      }),
    ],
  };
}

const person = (over: Partial<InsuredPerson> = {}) =>
  baseInsured({
    person_name: 'Anna',
    bre_structure: breLadder('2025-01-01', 1),
    cover: { self_retention: 300, premiums: premium(400) },
    ...over,
  });

/** The verdict on the first of the given invoices. */
function judge(invoices: InvoiceWithPositions[], insuredPerson: InsuredPerson | null = person()) {
  const radarOf = createRadarLookup(insuredPerson ? [insuredPerson] : [], invoices, RADAR);
  return submissionVerdict({
    invoice: invoices[0]!,
    radar: radarForInvoice(invoices[0]!, radarOf),
    insuredPerson,
    history: invoices,
  });
}

describe('submissionVerdict', () => {
  it('advises to submit and shows the sum behind it', () => {
    const { title, text, keep, calculation } = judge([invoice('a', 2000)]);
    expect({ title, text, keep }).toEqual({
      title: 'Einreichen lohnt sich',
      text: '',
      keep: false,
    });
    expect(calculation!.payout).toBe(1700);
    expect(calculation!.lostRefund).toBeGreaterThan(0);
    expect(calculation!.benefit).toBeCloseTo(1700 - calculation!.lostRefund, 2);
    expect(calculation!.benefit).toBeGreaterThan(0);
  });

  it('says which other invoices are counted in', () => {
    const settled = invoice('b', 100, { submission: 'eingereicht' });
    expect(judge([invoice('a', 2000), settled]).text).toBe(
      'Gerechnet mit allen Rechnungen von Anna aus 2026.',
    );
    expect(judge([invoice('a', 2000), invoice('c', 50)]).text).toBe(
      'Gerechnet mit allen Rechnungen von Anna aus 2026. 1 andere ist noch nicht eingereicht.',
    );
  });

  it('advises to keep the invoice while the premium refund is worth more', () => {
    const { title, keep, calculation } = judge([invoice('a', 350)]);
    expect({ title, keep }).toEqual({ title: 'Lieber behalten', keep: true });
    expect(calculation!.payout).toBe(50);
    expect(calculation!.benefit).toBeLessThan(0);
  });

  it('costs nothing below the Selbstbehalt', () => {
    const { title, text, keep, calculation } = judge([invoice('a', 67.02)]);
    expect({ title, keep, calculation }).toEqual({
      title: 'Einreichen kostet nichts',
      keep: false,
      calculation: null,
    });
    expect(text).toBe(
      'Anna liegt 2026 mit 67,02\u00a0€ unter dem Selbstbehalt von 300,00\u00a0€. ' +
        'Die Kasse zahlt nichts aus, und die Rückerstattung bleibt.',
    );
  });

  it('has nothing to weigh up once the Selbstbehalt is used up', () => {
    const settled = invoice('b', 400, { submission: 'erstattet' });
    expect(judge([invoice('a', 88), settled])).toMatchObject({
      title: 'Einreichen lohnt sich',
      text: 'Der Selbstbehalt 2026 ist aufgebraucht. Die Rückerstattung für 2026 ist ohnehin weg.',
      calculation: null,
    });
  });

  it('mentions no premium refund for a tariff without one', () => {
    const noLadder = person({ bre_structure: null });
    const settled = invoice('b', 400, { submission: 'erstattet' });
    expect(judge([invoice('a', 88), settled], noLadder).text).toBe(
      'Der Selbstbehalt 2026 ist aufgebraucht.',
    );
    expect(judge([invoice('a', 88)], noLadder).text).toMatch(/Die Kasse zahlt nichts aus\.$/);
    expect(judge([invoice('a', 500)], noLadder)).toMatchObject({
      title: 'Einreichen lohnt sich',
      calculation: null,
    });
  });

  it('suggests keeping what the tariff does not cover', () => {
    expect(judge([invoice('a', 0)])).toMatchObject({ title: 'Nichts zu erstatten', keep: true });
  });

  it('does not judge without the person or an estimate', () => {
    expect(judge([invoice('a', 100)], null).title).toBe('Lohnt sich Einreichen?');
    expect(judge([invoice('a', null)]).title).toBe('Lohnt sich Einreichen?');
  });

  it('still judges an invoice without an estimate when the year is clear', () => {
    expect(judge([invoice('a', null), invoice('b', 2000)]).title).toBe('Einreichen lohnt sich');
  });
});

describe('submittableSiblings', () => {
  it('lists what can follow in the same year', () => {
    const ids = submittableSiblings(invoice('a', 2000), [
      invoice('a', 2000),
      invoice('open', 50),
      invoice('unknown', null),
      invoice('nothing', 0),
      invoice('unchecked', 50, { review: 'neu' }),
      invoice('submitted', 50, { submission: 'eingereicht' }),
      invoice('last-year', 50, {}, '2025-05-20'),
      { ...invoice('someone-else', 50), insured_person_id: 'ip-2' },
    ]).map((other) => other.id);
    expect(ids).toEqual(['open']);
  });
});

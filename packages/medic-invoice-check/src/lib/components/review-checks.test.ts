// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import type { ScanResult } from '../ocr/scan-flow';
import type { ReviewPositionRow } from './invoice-review-types';
import {
  calculatedAmountOf,
  describeUnreadable,
  hasAmountMismatch,
  isUnreadable,
  missingHeaderFields,
  needsAttention,
  selectZero,
  summarizeReview,
} from './review-checks';

const position = (parts: Partial<ReviewPositionRow> = {}): ReviewPositionRow => ({
  goae_number: '1',
  goae_category: 'GOÄ',
  quantity: 1,
  treatment_date: '',
  description: 'Beratung',
  multiplier: 2.3,
  base_amount: 4.66,
  charged_amount: 10.72,
  is_valid: true,
  flag_reason: null,
  confidence: 1,
  benefit_category: null,
  ...parts,
});

describe('a position that needs a look', () => {
  it.each([
    ['passes and was read well', {}, false],
    ['breaks a rule', { is_valid: false }, true],
    ['is not checked yet', { is_valid: null }, true],
    ['was read uncertainly', { confidence: 0.5 }, true],
  ])('%s', (_, parts, expected) => {
    expect(needsAttention(position(parts))).toBe(expected);
  });

  it('compares the Betrag with Basis × Faktor × Anzahl', () => {
    expect(hasAmountMismatch(position())).toBe(false);
    expect(hasAmountMismatch(position({ charged_amount: 12 }))).toBe(true);
    expect(calculatedAmountOf(position({ quantity: 2 }))).toBe(21.44);
  });

  it('knows no Faktor without a fee schedule', () => {
    const materials = position({ goae_category: 'Auslagenersatz', quantity: 2, base_amount: 5 });
    expect(calculatedAmountOf(materials)).toBe(10);
    expect(hasAmountMismatch(materials)).toBe(false);
  });

  it('counts emptied fields as zero', () => {
    const emptied = { base_amount: undefined, multiplier: undefined, quantity: undefined };
    expect(calculatedAmountOf(position(emptied as never))).toBe(0);
  });
});

describe('summarizeReview', () => {
  const bad = position({ is_valid: false });
  const summary = (
    positions: ReviewPositionRow[],
    rest: { totalGap?: number; totalStated?: boolean; lowConfidence?: boolean } = {},
  ) =>
    summarizeReview({ positions, totalGap: 0, totalStated: true, lowConfidence: false, ...rest });

  it.each([
    [[position()], 'Die Position passt'],
    [[position(), position()], '2 Positionen passen'],
  ])('is content when everything passes', (positions, title) => {
    expect(summary(positions)).toEqual({
      ok: true,
      title,
      text: 'Die Summe stimmt mit dem Rechnungsbetrag überein.',
    });
  });

  it('does not claim a comparison that was not possible', () => {
    expect(summary([position()], { totalStated: false }).text).toBe(
      'Ein Rechnungsbetrag zum Vergleichen wurde nicht erkannt.',
    );
  });

  it.each([
    [[bad], 'Die Position fällt auf', ''],
    [[bad, position()], '1 von 2 Positionen fällt auf', 'Die andere passt.'],
    [[bad, bad, position()], '2 von 3 Positionen fallen auf', 'Die andere passt.'],
    [[bad, position(), position()], '1 von 3 Positionen fällt auf', 'Die übrigen 2 passen.'],
  ])('counts what needs a look', (positions, title, text) => {
    expect(summary(positions)).toEqual({ ok: false, title, text });
  });

  it('names the sum when that is all that is wrong', () => {
    expect(summary([position()], { totalGap: 5 })).toEqual({
      ok: false,
      title: 'Die Position passt',
      text: 'Nur die Summe stimmt nicht.',
    });
  });

  it('asks to check everything on a page that was hard to read', () => {
    expect(summary([position()], { lowConfidence: true }).title).toBe('Bitte alles prüfen');
  });

  it('says that positions are optional when none was read', () => {
    expect(summary([])).toMatchObject({ ok: false, title: 'Keine Positionen erkannt' });
  });
});

describe('an invoice that is hardly readable', () => {
  const scan = (parts: Partial<ScanResult['parsed']>) => ({
    parsed: {
      providerName: null,
      invoiceDate: null,
      invoiceNumber: null,
      printedTotal: null,
      positions: [],
      ...parts,
    } as unknown as ScanResult['parsed'],
  });

  it('has neither a position nor a total', () => {
    expect(isUnreadable(scan({ providerName: 'Praxis Muster' }))).toBe(true);
    expect(isUnreadable(scan({ printedTotal: 10 }))).toBe(false);
    expect(isUnreadable(scan({ positions: [{}] as never }))).toBe(false);
  });

  it('says what was recognised', () => {
    expect(describeUnreadable(scan({}))).toBe(
      'Es sind weder Positionen noch ein Betrag zu erkennen.',
    );
    expect(describeUnreadable(scan({ providerName: 'Praxis Muster' }))).toBe(
      'Erkannt ist nur die Praxis, weder Positionen noch ein Betrag.',
    );
    expect(
      describeUnreadable(
        scan({ providerName: 'Praxis Muster', invoiceDate: '2026-06-01', invoiceNumber: 'R-1' }),
      ),
    ).toBe(
      'Erkannt sind nur die Praxis, das Datum und die Nummer, weder Positionen noch ein Betrag.',
    );
  });

  it('names the required fields that are still open', () => {
    expect(missingHeaderFields(scan({}))).toEqual([
      'Leistungserbringer',
      'Rechnungsdatum',
      'Rechnungsbetrag',
    ]);
    // Without a printed total the sum of the positions stands in.
    expect(
      missingHeaderFields(
        scan({ providerName: 'P', invoiceDate: '2026-06-01', positions: [{}] as never }),
      ),
    ).toEqual([]);
  });
});

describe('selectZero', () => {
  it.each([
    ['0', 1],
    ['', 1],
    ['12.5', 0],
  ])('selects "%s" %i times', (value, length) => {
    let selected = 0;
    const currentTarget = { value, select: () => (selected += 1) };
    selectZero({ currentTarget } as unknown as FocusEvent);
    expect(selected).toBe(length);
  });
});

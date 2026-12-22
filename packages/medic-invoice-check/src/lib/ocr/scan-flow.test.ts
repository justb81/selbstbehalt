// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import {
  buildScanResult,
  inheritTreatmentDates,
  meanConfidence,
  ocrResultsToText,
  parsedPositionToRow,
  scheduleForProviderType,
  toReviewPositions,
} from './scan-flow';
import { textToOcrResults } from './scan-ocr';
import type { OcrResult } from './types';
import { loadFeeTable } from '@selbstbehalt/fee-rules';

const GOAE = await loadFeeTable('GOÄ');
const GOZ = await loadFeeTable('GOZ');

// A realistic GOÄ invoice: one clean line (250), one over the §5 limit (75 at
// 3.5 > 2.3), and one unknown Ziffer.
const SAMPLE = [
  'Praxis Dr. med. Mustermann',
  'Rechnungsdatum: 15.03.2026',
  'Rechnungs-Nr: R-2026-001',
  '250  Blutentnahme         2,3    5,36',
  '75   Krankheitsbericht    3,5   26,53',
  '99999 Unbekannte Leistung 1,0    9,99',
].join('\n');

describe('ocrResultsToText / meanConfidence', () => {
  it('joins recognised lines with newlines', () => {
    const results: OcrResult[] = [
      { text: 'a', bbox: { points: [] }, confidence: 1 },
      { text: 'b', bbox: { points: [] }, confidence: 1 },
    ];
    expect(ocrResultsToText(results)).toBe('a\nb');
  });

  it('averages confidence and defaults to 1 with no lines', () => {
    expect(meanConfidence([])).toBe(1);
    expect(
      meanConfidence([
        { text: 'a', bbox: { points: [] }, confidence: 0.6 },
        { text: 'b', bbox: { points: [] }, confidence: 0.8 },
      ]),
    ).toBeCloseTo(0.7);
  });
});

describe('buildScanResult', () => {
  it('detects the provider type from the OCR text and parses against the derived schedule', () => {
    const result = buildScanResult(textToOcrResults(SAMPLE), [GOAE, GOZ]);

    expect(result.providerType).toBe('arzt');
    expect(result.schedule).toBe('GOÄ');
    expect(result.parsed.invoiceDate).toBe('2026-03-15');
    expect(result.parsed.invoiceNumber).toBe('R-2026-001');
    expect(result.parsed.positions).toHaveLength(3);
    expect(result.parsed.totalAmount).toBeCloseTo(41.88);

    const [blut, bericht, unknown] = result.parsed.positions;
    expect(blut?.isValid).toBe(true);
    expect(bericht?.flags.some((f) => f.code === 'multiplier_exceeds_limit')).toBe(true);
    expect(unknown?.known).toBe(false);
  });

  it('detects a dentist invoice and parses against GOZ instead', () => {
    const dentistSample = [
      'Zahnarztpraxis Dr. med. dent. Mustermann',
      '30   Eingehende Untersuchung   2,3   14,51',
    ].join('\n');
    const result = buildScanResult(textToOcrResults(dentistSample), [GOAE, GOZ]);
    expect(result.providerType).toBe('zahnarzt');
    expect(result.schedule).toBe('GOZ');
    expect(result.parsed.positions[0]?.feeSchedule).toBe('GOZ');
  });

  it('accepts a single-table array', () => {
    const result = buildScanResult(textToOcrResults(SAMPLE), [GOAE]);
    expect(result.schedule).toBe('GOÄ');
    expect(result.parsed.positions).toHaveLength(3);
  });

  it('aligns per-position confidence by order, even for duplicate line text', () => {
    // Two identical position lines must keep their own confidences (no collapse
    // to a single min-merged value); the header line is ignored.
    const results: OcrResult[] = [
      { text: 'Rechnungsdatum: 15.03.2026', bbox: { points: [] }, confidence: 0.99 },
      { text: '250  Blutentnahme  2,3  5,36', bbox: { points: [] }, confidence: 0.4 },
      { text: '250  Blutentnahme  2,3  5,36', bbox: { points: [] }, confidence: 0.95 },
    ];
    const result = buildScanResult(results, [GOAE]);
    expect(result.parsed.positions).toHaveLength(2);
    expect(toReviewPositions(result).map((r) => r.confidence)).toEqual([0.4, 0.95]);
  });

  it('keeps the recognised lines so the review screen can locate a position', () => {
    const results = textToOcrResults(SAMPLE);
    const result = buildScanResult(results, [GOAE]);
    expect(result.lines).toEqual(results);
  });
});

describe('source line of each position', () => {
  const line = (text: string, confidence = 1): OcrResult => ({
    text,
    bbox: { points: [] },
    confidence,
  });
  /** `[line index, confidence]` per review row. */
  const sources = (results: OcrResult[]) =>
    toReviewPositions(buildScanResult(results, [GOAE, GOZ])).map((r) => [
      r.line_index,
      r.confidence,
    ]);

  it('points at the line of each parsed position, skipping header lines', () => {
    const result = buildScanResult(textToOcrResults(SAMPLE), [GOAE]);
    // SAMPLE has three header lines, then three position lines.
    expect(toReviewPositions(result).map((r) => r.line_index)).toEqual([3, 4, 5]);
    result.parsed.positions.forEach((position) => {
      expect(result.lines[position.sourceLineIndex!]!.text).toContain(position.ziffer);
    });
  });

  it('covers the §9-GOZ practice-lab summary line, which parsePositionLine rejects', () => {
    const results = [
      line('30   Eingehende Untersuchung   2,3   14,51', 0.9),
      line('Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91', 0.6),
    ];
    expect(sources(results)).toEqual([
      [0, 0.9],
      [1, 0.6],
    ]);
  });

  it('stays correct after a repeated summary line, which yields no second position', () => {
    const summary = 'Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91';
    const results = [
      line(summary, 0.6),
      line(summary, 0.5),
      line('30   Eingehende Untersuchung   2,3   14,51', 0.9),
    ];
    expect(sources(results)).toEqual([
      [0, 0.6],
      [2, 0.9],
    ]);
  });

  it('keeps the head line when a wrapped amount is joined onto it', () => {
    const results = [
      line('Ä1 Beratung, auch mittels Fernsprecher 2,3000 1', 0.9),
      line('10,72', 0.4),
      line('75   Krankheitsbericht  3,5  26,53', 0.7),
    ];
    expect(sources(results)).toEqual([
      [0, 0.9],
      [2, 0.7],
    ]);
  });

  it('points at the figures line when the head line alone is no position', () => {
    const results = [line('250 Blutentnahme', 0.9), line('2,3 5,36', 0.4)];
    expect(sources(results)).toEqual([[1, 0.4]]);
  });

  it('points at the head when no joined line reads as a position by itself', () => {
    const results = [line('250 Blutentnahme', 0.8), line('2,3', 0.5), line('5,36', 0.4)];
    expect(sources(results)).toEqual([[0, 0.8]]);
  });

  it('keeps the head line of a wrapped description', () => {
    const results = [
      line('250  Blutentnahme  2,3  5,36', 0.9),
      line('aus der Vene', 0.3),
      line('75   Krankheitsbericht  3,5  26,53', 0.7),
    ];
    expect(sources(results)).toEqual([
      [0, 0.9],
      [2, 0.7],
    ]);
  });

  it('counts a result containing a line break as one line', () => {
    const results = [
      line('Praxis Dr. med.\nMustermann'),
      line('250  Blutentnahme  2,3  5,36', 0.4),
    ];
    expect(sources(results)).toEqual([[1, 0.4]]);
  });
});

describe('scheduleForProviderType', () => {
  it('maps zahnarzt/kieferorthopaede to GOZ and everything else to GOÄ', () => {
    expect(scheduleForProviderType('arzt')).toBe('GOÄ');
    expect(scheduleForProviderType('zahnarzt')).toBe('GOZ');
    expect(scheduleForProviderType('kieferorthopaede')).toBe('GOZ');
    expect(scheduleForProviderType('krankenhaus')).toBe('GOÄ');
    expect(scheduleForProviderType('sonstiges')).toBe('GOÄ');
  });
});

describe('toReviewPositions', () => {
  const scan = buildScanResult(textToOcrResults(SAMPLE), [GOAE]);

  it('builds editable rows carrying flags', () => {
    const rows = toReviewPositions(scan);
    expect(rows[0]).toMatchObject({ is_valid: true, flag_reason: null, goae_category: 'GOÄ' });
    expect(rows[1]?.is_valid).toBe(false);
    expect(rows[1]?.flag_reason).toContain('Steigerungsfaktor');
  });

  it('detects Auslagenersatz (§10 GOÄ) from the description and overrides the category', () => {
    const auslagenScan = buildScanResult(
      textToOcrResults('250  Blutentnahme  2,3  5,36\n9999 Portopauschale Versandkosten 1,0  2,80'),
      [GOAE],
    );
    const rows = toReviewPositions(auslagenScan);
    expect(rows[0]?.goae_category).toBe('GOÄ');
    expect(rows[1]?.goae_category).toBe('Auslagenersatz');
  });

  it('leaves a position without a source line unlocated', () => {
    const row = parsedPositionToRow(scan.parsed.positions[0]!, {
      confidence: 1,
      lineIndex: null,
    });
    expect(row.line_index).toBeNull();
    const detached = {
      ...scan,
      parsed: {
        ...scan.parsed,
        positions: [{ ...scan.parsed.positions[0]!, sourceLineIndex: undefined }],
      },
    };
    expect(toReviewPositions(detached)[0]).toMatchObject({ line_index: null, confidence: 1 });
  });

  it('passes a treatment date on to the rows below it', () => {
    const row = toReviewPositions(scan)[0]!;
    const rows = inheritTreatmentDates([
      row,
      { ...row, treatment_date: '2026-03-01' },
      row,
      { ...row, treatment_date: '2026-03-02' },
    ]);
    expect(rows.map((r) => r.treatment_date)).toEqual([
      '',
      '2026-03-01',
      '2026-03-01',
      '2026-03-02',
    ]);
  });
});

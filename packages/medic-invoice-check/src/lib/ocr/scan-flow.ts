// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Scan-flow orchestration (docs/architecture.md §6.1, issue #26) — the pure glue that
 * turns recognised OCR lines into a reviewable, savable invoice:
 *
 *   OCR lines  →  joined text  →  GOÄ/GOZ/GOT parser (#16)  →  ScanResult
 *   ScanResult  →  editable review rows
 *
 * Everything here is framework-agnostic and deterministic so the whole pipeline
 * is unit-testable without a worker, a camera or a DOM. The components
 * (`OCRScanner`, `InvoiceReview`) compose these.
 *
 * **Privacy by design:** only recognised text and structured metadata travel
 * through these helpers — never the image (docs/architecture.md §8.1).
 */
import { joinFlagReasons, type GoaeCategory, type ProviderType } from '@selbstbehalt/shared';

import {
  detectProviderType,
  isAuslagenersatzDescription,
  parseInvoice,
  type ParsedInvoice,
  type ParsedPosition,
  type FeeScheduleId,
  type FeeScheduleTable,
  type ValidationContext,
} from '@selbstbehalt/fee-rules';

import type { ReviewPositionRow } from '../components/invoice-review-types';
import type { OcrResult } from './types';

/** Default OCR confidence below which a line/field is flagged as uncertain. */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.8;

/**
 * The result of scanning one image: the parsed invoice plus the provenance the
 * review screen needs — which schedule it was parsed against, the raw OCR text
 * (kept only in memory for review/opt-in save), and the recognised lines with
 * their OCR confidence so the UI can flag uncertain reads.
 */
export interface ScanResult {
  /** Fee schedule the positions were parsed and validated against. */
  schedule: FeeScheduleId;
  /**
   * Provider type guessed from the OCR text (issues #183/#224) — what
   * determined {@link schedule}. Preselects the invoice header's "Art" field;
   * the user can still correct it like any other extracted field.
   */
  providerType: ProviderType;
  /** The recognised text, newline-joined (for review + optional `ocr_raw`). */
  ocrText: string;
  /**
   * The recognised lines themselves, in order — kept so the review screen can
   * locate a position on the page image via `OcrResult.bbox` (see `./preview`)
   * and read its confidence, both through `ParsedPosition.sourceLineIndex`.
   * In memory only: never serialised into the invoice payload.
   */
  lines: OcrResult[];
  /** The fully parsed + validated invoice. */
  parsed: ParsedInvoice;
  /** Mean OCR confidence across all recognised lines, in `[0, 1]`. */
  meanConfidence: number;
}

/** An insured person the scanned invoice can be filed under (review dropdown). */
export interface InsuredOption {
  id: string;
  label: string;
}

/** Joins recognised OCR lines into a single text block for the parser. */
export function ocrResultsToText(results: OcrResult[]): string {
  // One text line per result, so a parsed position's `sourceLineIndex` is an
  // index into the results.
  return results.map((r) => r.text.replace(/[\r\n]+/g, ' ')).join('\n');
}

/** Mean confidence across recognised lines; `1` when there are none. */
export function meanConfidence(results: OcrResult[]): number {
  if (results.length === 0) return 1;
  const sum = results.reduce((acc, r) => acc + r.confidence, 0);
  return sum / results.length;
}

/**
 * Provider type → primary fee schedule (issues #183/#224): `zahnarzt` and
 * `kieferorthopaede` bill under `GOZ`; everything else defaults to `GOÄ`.
 * The counterpart to {@link detectProviderType} — together they replace the
 * removed pre-scan Gebührenordnung dropdown.
 */
export function scheduleForProviderType(type: ProviderType): FeeScheduleId {
  return type === 'zahnarzt' || type === 'kieferorthopaede' ? 'GOZ' : 'GOÄ';
}

/**
 * Parses recognised OCR lines into a {@link ScanResult}. The provider type
 * (and from it, the primary schedule) is guessed from the OCR text itself
 * rather than passed in — see {@link detectProviderType} — so `tables` is
 * simply every schedule the caller supports; whichever one matches the
 * guessed schedule is tried first, with the rest available as fallback for
 * per-line prefix overrides (`Ä`/`Z`) elsewhere on the same invoice.
 */
export function buildScanResult(
  results: OcrResult[],
  tables: FeeScheduleTable[],
  context: ValidationContext = {},
): ScanResult {
  const ocrText = ocrResultsToText(results);
  const providerType = detectProviderType(ocrText);
  const schedule = scheduleForProviderType(providerType);
  const primary = tables.find((t) => t.feeSchedule === schedule) ?? tables[0]!;
  const ordered = [primary, ...tables.filter((t) => t !== primary)];
  const parsed = parseInvoice(ocrText, ordered, context);
  return {
    schedule,
    providerType,
    ocrText,
    lines: results,
    parsed,
    meanConfidence: meanConfidence(results),
  };
}

/** Combined flag reasons of a parsed position, or null when the line is clean. */
export function flagReasonOf(position: Pick<ParsedPosition, 'flags'>): string | null {
  return joinFlagReasons(position.flags.map((f) => f.reason));
}

/**
 * The editable review row of a parsed position. The category is the position's
 * fee schedule, or a non-fee-schedule one: `Material-/Laborkosten` for a §9-GOZ
 * practice-lab summary line, `Auslagenersatz` (§10 GOÄ, e.g. Porto-/Versandkosten)
 * when the description matches {@link isAuslagenersatzDescription} — both
 * overridable by the user. `confidence` and `lineIndex` are carried on the row so
 * they survive rows being reordered or removed.
 */
export function parsedPositionToRow(
  p: ParsedPosition,
  { confidence, lineIndex }: { confidence: number; lineIndex: number | null },
): ReviewPositionRow {
  return {
    goae_number: p.ziffer,
    goae_category:
      p.nonScheduleCategory ??
      (isAuslagenersatzDescription(p.description)
        ? 'Auslagenersatz'
        : (p.feeSchedule as GoaeCategory)),
    quantity: p.quantity,
    treatment_date: p.treatmentDate ?? '',
    description: p.description ?? '',
    multiplier: p.multiplier,
    base_amount: p.baseAmount ?? 0,
    charged_amount: p.chargedAmount,
    is_valid: p.isValid,
    flag_reason: flagReasonOf(p),
    confidence,
    line_index: lineIndex,
    benefit_category: null,
  };
}

/**
 * Propagates treatment dates forward: a row without its own date inherits the
 * date of the nearest preceding row that has one (Sammelrechnung convention — the
 * date printed once at the top of a block applies to all lines below until a new
 * date appears).
 */
export function inheritTreatmentDates(rows: ReviewPositionRow[]): ReviewPositionRow[] {
  let lastDate = '';
  return rows.map((row) => {
    if (row.treatment_date) {
      lastDate = row.treatment_date;
      return row;
    }
    return lastDate ? { ...row, treatment_date: lastDate } : row;
  });
}

/** Builds the initial editable rows from a scan. */
export function toReviewPositions(scan: ScanResult): ReviewPositionRow[] {
  return inheritTreatmentDates(
    scan.parsed.positions.map((p) => {
      const line = p.sourceLineIndex === undefined ? undefined : scan.lines[p.sourceLineIndex];
      return parsedPositionToRow(p, {
        confidence: line?.confidence ?? 1,
        lineIndex: line ? p.sourceLineIndex! : null,
      });
    }),
  );
}

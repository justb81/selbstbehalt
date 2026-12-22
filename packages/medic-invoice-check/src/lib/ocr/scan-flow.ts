// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Scan-flow orchestration (docs/architecture.md §6.1, issue #26) — the pure glue that
 * turns recognised OCR lines into a reviewable, savable invoice:
 *
 *   OCR lines  →  joined text  →  GOÄ/GOZ/GOT parser (#16)  →  ScanResult
 *   ScanResult (+ user edits)  →  InvoiceCreatePayload  →  POST /api/invoices
 *
 * Everything here is framework-agnostic and deterministic so the whole pipeline
 * is unit-testable without a worker, a camera or a DOM. The components
 * (`OCRScanner`, `InvoiceReview`) and the `/invoices/scan` route compose these.
 *
 * **Privacy by design:** only recognised text and structured metadata travel
 * through these helpers — never the image. The {@link InvoiceCreatePayload} this
 * builds carries no image; `ocr_raw` is saved by default on every scanned
 * invoice and can be opted out via the UI (docs/architecture.md §8.1).
 */
import {
  invoiceCreatePayloadSchema,
  roundCents,
  type GoaeCategory,
  type InvoiceCreatePayload,
  type ProviderType,
} from '@selbstbehalt/shared';

import {
  detectProviderType,
  isAuslagenersatzDescription,
  isBelegSectionMarker,
  matchMaterialLaborSummary,
  parseInvoice,
  parsePositionLine,
  type ValidationContext,
} from '@selbstbehalt/fee-rules';
import type { ParsedInvoice } from '@selbstbehalt/fee-rules';
import type { FeeScheduleId, FeeScheduleTable } from '@selbstbehalt/fee-rules';

import type { OcrResult } from './types';

/** Default OCR confidence below which a line/field is flagged as uncertain. */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.8;

/**
 * The result of scanning one image: the parsed invoice plus the provenance the
 * review screen needs — which schedule it was parsed against, the raw OCR text
 * (kept only in memory for review/opt-in save), and per-line/per-position OCR
 * confidence so the UI can flag uncertain reads.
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
   * locate a position on the page image via `OcrResult.bbox` (see `./preview`).
   * In memory only: never serialised into the invoice payload.
   */
  lines: OcrResult[];
  /** The fully parsed + validated invoice. */
  parsed: ParsedInvoice;
  /** Mean OCR confidence across all recognised lines, in `[0, 1]`. */
  meanConfidence: number;
  /**
   * OCR confidence for each parsed position, aligned to
   * {@link ParsedInvoice.positions} by index — both are derived from the same
   * recognised lines in the same order, so the k-th position-line's confidence
   * lines up with the k-th parsed position (no stringly-typed re-matching).
   */
  positionConfidence: number[];
  /**
   * Index into {@link lines} of the recognised line each parsed position came
   * from, aligned to {@link ParsedInvoice.positions} the same way. Lets the
   * review screen highlight the exact line on the page image behind a row.
   */
  positionLineIndex: number[];
}

/** An insured person the scanned invoice can be filed under (review dropdown). */
export interface InsuredOption {
  id: string;
  label: string;
}

/** Joins recognised OCR lines into a single text block for the parser. */
export function ocrResultsToText(results: OcrResult[]): string {
  return results.map((r) => r.text).join('\n');
}

/** Mean confidence across recognised lines; `1` when there are none. */
export function meanConfidence(results: OcrResult[]): number {
  if (results.length === 0) return 1;
  const sum = results.reduce((acc, r) => acc + r.confidence, 0);
  return sum / results.length;
}

/**
 * Indices of the recognised lines the parser reads as positions, in order.
 * `parseInvoice` extracts positions from the same lines in the same order, so
 * this array aligns 1:1 with {@link ParsedInvoice.positions} by index — robust to
 * duplicate line text and whitespace differences, unlike a text-keyed lookup.
 *
 * Mirrors {@link extractPositions}' two dental special cases (#251): a §9-GOZ
 * practice-lab summary line is counted (it becomes one Material-/Laborkosten
 * position even though {@link parsePositionLine} rejects it), and an attached
 * Eigenlabor-/Materialbeleg truncates the count (its lines are not extracted).
 *
 * This is the single walk of the lines that both {@link positionConfidences} and
 * the per-position source-line provenance derive from, so the two special cases
 * above can never drift apart between them.
 */
export function positionLineIndices(results: OcrResult[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    const summary = matchMaterialLaborSummary(r.text);
    if (summary === null && isBelegSectionMarker(r.text)) break;
    if (summary !== null || parsePositionLine(r.text)) out.push(i);
  }
  return out;
}

/**
 * Confidence of each recognised position line, index-aligned with
 * {@link ParsedInvoice.positions}. Derived from {@link positionLineIndices}.
 */
function positionConfidences(results: OcrResult[], indices: number[]): number[] {
  return indices.map((i) => results[i]?.confidence ?? 1);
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
  const lineIndices = positionLineIndices(results);
  return {
    schedule,
    providerType,
    ocrText,
    lines: results,
    parsed,
    meanConfidence: meanConfidence(results),
    positionConfidence: positionConfidences(results, lineIndices),
    positionLineIndex: lineIndices,
  };
}

/** A single editable invoice line in the review screen. */
export interface ReviewPosition {
  /** Billing number (Ziffer). */
  goaeNumber: string;
  /**
   * Fee schedule this position is billed under (GOÄ / GOZ / GOT), or a
   * non-fee-schedule category: `Material-/Laborkosten` for a §9-GOZ practice-lab
   * summary line (from `ParsedPosition.nonScheduleCategory`), or `Auslagenersatz`
   * (§10 GOÄ, e.g. Porto-/Versandkosten) when the description matched
   * {@link isAuslagenersatzDescription} — both overridable by the user.
   */
  goaeCategory: GoaeCategory;
  /** Anzahl (quantity). */
  quantity: number;
  /**
   * Leistungsdatum (ISO YYYY-MM-DD) extracted from a per-line date prefix on
   * Sammelrechnungen. `null` when not stated. Used for BRE year assignment and
   * session-scoped constraint checking.
   */
  treatmentDate: string | null;
  description: string | null;
  multiplier: number;
  baseAmount: number;
  chargedAmount: number;
  /** False when the position carries a §5 / lookup flag. */
  isValid: boolean;
  /** Combined flag reasons, or null when the line is clean. */
  flagReason: string | null;
  /**
   * OCR confidence of this line, carried on the row so per-row uncertainty
   * markers stay correct after rows are reordered or removed (not indexed back
   * into the scan).
   */
  confidence: number;
  /**
   * Index of the recognised line this row was parsed from
   * ({@link ScanResult.lines}), so the review screen can highlight it on the page
   * image. Carried on the row for the same reason as {@link confidence}. `null`
   * for a row the user added by hand, or one whose source line is unknown.
   */
  lineIndex: number | null;
}

/** The full, user-confirmed review state the save step serialises. */
export interface ReviewState {
  insuredPersonId: string;
  invoiceDate: string;
  /** Zahlungsziel; omitted/null lets the server-side default apply (issue #288). */
  paymentDueDate?: string | null;
  invoiceNumber: string | null;
  providerName: string;
  providerType: ProviderType;
  schedule: FeeScheduleId;
  positions: ReviewPosition[];
  /** Raw OCR text to persist for later re-parsing and auditing (saved by default). */
  ocrRaw?: string | null;
}

/**
 * Builds the initial editable positions from a scan, carrying per-row confidence.
 * Propagates treatment dates forward: a position without its own date inherits
 * the date from the nearest preceding position that carries one (Sammelrechnung
 * convention — the date printed once at the top of a block applies to all lines
 * below until a new date appears).
 */
export function toReviewPositions(scan: ScanResult): ReviewPosition[] {
  let lastDate: string | null = null;
  return scan.parsed.positions.map((p, i) => {
    if (p.treatmentDate !== null) lastDate = p.treatmentDate;
    return {
      goaeNumber: p.ziffer,
      goaeCategory:
        p.nonScheduleCategory ??
        (isAuslagenersatzDescription(p.description) ? 'Auslagenersatz' : p.feeSchedule),
      quantity: p.quantity,
      treatmentDate: p.treatmentDate ?? lastDate,
      description: p.description ?? null,
      multiplier: p.multiplier,
      baseAmount: p.baseAmount ?? 0,
      chargedAmount: p.chargedAmount,
      isValid: p.isValid,
      flagReason: p.flags.length > 0 ? p.flags.map((f) => f.reason).join(' ') : null,
      confidence: scan.positionConfidence[i] ?? 1,
      lineIndex: scan.positionLineIndex[i] ?? null,
    };
  });
}

/**
 * Serialises a confirmed {@link ReviewState} into the `POST /api/invoices` body
 * (§5.4). The total is recomputed from the (possibly edited) lines so it always
 * matches what is saved. Validates against the shared schema so a malformed
 * payload fails here, before the request, with a Zod error.
 */
export function toInvoicePayload(state: ReviewState): InvoiceCreatePayload {
  const positions = state.positions.map((p) => ({
    goae_number: p.goaeNumber,
    goae_category: p.goaeCategory,
    quantity: p.quantity,
    treatment_date: p.treatmentDate ?? state.invoiceDate,
    description: p.description,
    multiplier: p.multiplier,
    base_amount: roundCents(p.baseAmount),
    charged_amount: roundCents(p.chargedAmount),
    is_valid: p.isValid,
    flag_reason: p.flagReason,
  }));
  const totalAmount = roundCents(positions.reduce((sum, p) => sum + p.charged_amount, 0));

  return invoiceCreatePayloadSchema.parse({
    insured_person_id: state.insuredPersonId,
    invoice_date: state.invoiceDate,
    payment_due_date: state.paymentDueDate ?? null,
    invoice_number: state.invoiceNumber,
    provider_name: state.providerName,
    provider_type: state.providerType,
    total_amount: totalAmount,
    ocr_raw: state.ocrRaw ?? null,
    positions,
  });
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * GOÄ/GOZ/GOT invoice structure parser & validator — one of the two
 * domain-critical algorithms (see docs/architecture.md §8.3, CLAUDE.md).
 *
 * Pure, deterministic, **no LLM**. The parser is the consumer side of the
 * `fee-schedule/v1` format (see docs/data-format.md, `../data/fee-schedule`):
 * it
 *
 *  1. extracts invoice fields and line items from (OCR'd) text,
 *  2. looks each line up in a generated {@link FeeScheduleTable}
 *     (`../data/{goae,goz,got}.json`), normalising the Ziffer first,
 *  3. validates each position against the §5 multiplier limits **read from the
 *     table data** (`maxMultiplier` per entry, `multiplierLimits` per category)
 *     — never hard-coded — and its amount against Basis × Faktor × Anzahl, and
 *  4. validates the whole invoice against the cross-number dependency model
 *     (`constraints` per entry, `constraintGroups` spanning numbers).
 *
 * Both the per-position limits and the dependency rules live in the data, so
 * regenerating the tables (or adding GOZ/GOT) needs no parser change.
 *
 * ## Supported line layout
 *
 * A position line starts with a Ziffer and ends with a EUR amount. Two column
 * orders are recognised:
 *
 * ```
 * 1    Beratung                 2,3    10,72        ← Faktor Betrag
 * 250  Infusion        2x       1,8     8,40        ← Faktor (2×) Betrag
 * 250  Infusion        3        1,8     8,40        ← Anzahl Faktor Betrag
 * Ä6   Untersuchung             2,3000  1   13,41   ← Faktor Anzahl Betrag
 * ```
 *
 * The `Ä`/`Z` prefix that some printers add before GOÄ/GOZ codes is stripped.
 * A leading treatment date (`DD.MM.YY[YY]`) is stripped before matching.
 * A bare-number line following a position line (OCR split of the amount onto its
 * own line) is joined back before parsing.
 *
 * The trailing run of numbers is read right-to-left as
 * `[… Anzahl] Faktor Betrag` (standard) or `Faktor Anzahl Betrag` (detected when
 * the Faktor slot holds a whole integer and the preceding value is a decimal).
 * An explicit quantity marker (`2x` / `2×`) overrides both heuristics.
 * Provide a single total amount per line (no separate Einzel-/Gesamtbetrag columns).
 *
 * The total printed on the invoice ({@link extractPrintedTotal}) is read separately
 * from the sum of the positions, so the review can spot a line that is missing or
 * misread.
 */

import {
  addDaysIso,
  daysUntilDue,
  formatEur,
  roundCents,
  toIsoDate,
  type BenefitCategory,
  type GoaeCategory,
  type ProviderType,
} from '@selbstbehalt/shared';

import type {
  Constraint,
  FeeCategory,
  FeeEntry,
  FeeScheduleId,
  FeeScheduleTable,
} from './data/fee-schedule.js';
import { amountMatchesFee, amountMismatchReason, formatFactor } from './charged-amount.js';

/** Floating-point tolerance for factor / amount comparisons. */
const EPS = 1e-6;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A line item as extracted from text, before any table lookup. */
export interface RawPosition {
  /** Billing number exactly as it appeared in the text. */
  ziffer: string;
  /** Anzahl (quantity); defaults to 1 when not stated. */
  quantity: number;
  /** Steigerungsfaktor (multiplier). */
  multiplier: number;
  /** Amount charged on the line, in EUR. */
  chargedAmount: number;
  /** The raw source line, kept for auditing the extraction. */
  raw: string;
  /**
   * Description text extracted directly from the OCR line — the words between
   * the Ziffer and the trailing numeric tokens (multiplier / amount). `null`
   * when no descriptive text was found on the line.
   */
  ocrDescription?: string | null;
  /**
   * Leistungsdatum (treatment date) as ISO `YYYY-MM-DD`, extracted from the
   * per-line date prefix (e.g. `07.05.24`). `null` when the line has no prefix.
   * Relevant for Sammelrechnungen: different positions may fall in different
   * years, and the BRE always uses the treatment date, not the invoice date.
   * Optional so tests that construct minimal `RawPosition` fixtures compile.
   */
  treatmentDate?: string | null;
  /**
   * Fee schedule identified from a prefix letter on the line (`Ä`→GOÄ,
   * `Z`→GOZ). `null` means "use the invoice's primary/default schedule".
   * Allows mixed GOÄ+GOZ invoices (e.g. an orthodontist billing GOZ codes plus
   * GOÄ consultation codes on the same invoice).
   * Optional so tests that construct minimal `RawPosition` fixtures compile.
   */
  detectedSchedule?: FeeScheduleId | null;
  /**
   * Set for non-fee-schedule Sammelpositionen extracted directly (no Ziffer, no
   * table lookup) — currently only the §9-GOZ practice-lab expense summary line
   * (`'Material-/Laborkosten'`). When set, {@link lookupPosition} skips the
   * Ziffer lookup and §5 check and marks the position valid; the tariff
   * benefit_category is derived later (frontend) from the invoice's honorar
   * positions, not from a table. `null`/absent for ordinary positions.
   */
  nonScheduleCategory?: GoaeCategory | null;
  /**
   * Index of the text line the position starts on, set by
   * {@link extractPositions}. Lets a caller trace a position back to its OCR
   * line (confidence, page highlight) without re-running the parser.
   */
  sourceLineIndex?: number;
}

/** Why a single position was flagged during lookup / §5 validation. */
export type PositionFlagCode =
  | 'unknown_ziffer'
  | 'ziffer_not_detected'
  | 'multiplier_exceeds_limit'
  | 'fixed_factor_mismatch'
  | 'amount_mismatch'
  | 'constraint_violation';

/** A per-position flag with a human-readable German reason. */
export interface PositionFlag {
  code: PositionFlagCode;
  reason: string;
}

/** A line item enriched with table data and per-position validation results. */
export interface ParsedPosition {
  /** Billing number as it appeared in the text. */
  ziffer: string;
  /** Normalised lookup key (leading zeros stripped, lower-cased suffix). */
  normalizedZiffer: string;
  /** Service description from the matched {@link FeeEntry}, if known. */
  description?: string;
  /** Anzahl (quantity). */
  quantity: number;
  /** Steigerungsfaktor billed. */
  multiplier: number;
  /** Amount charged, EUR. */
  chargedAmount: number;
  /** 1.0× basis amount from the entry; null when the Ziffer is unknown. */
  baseAmount: number | null;
  /** §5 multiplier category from the entry; null when unknown. */
  category: FeeCategory | null;
  /**
   * Tariff benefit area from the entry — the schedule-derivable default the
   * Erstattungs-Engine groups by (§5.5 `included_benefits`). `null` when the
   * Ziffer is unknown; for GOÄ the engine may still override ambulant→stationär
   * from the invoice context. See {@link FeeEntry.benefitCategory}.
   */
  benefitCategory: BenefitCategory | null;
  /** Flagging threshold from the entry; null when unknown. */
  maxMultiplier: number | null;
  /** Whether the Ziffer was found in the table. */
  known: boolean;
  /** True iff the position carries no flags. */
  isValid: boolean;
  /** Per-position flags (unknown Ziffer, §5 limit, fixed factor, amount mismatch). */
  flags: PositionFlag[];
  /**
   * Service duration in minutes, if known. Not extracted from OCR text (it is
   * rarely on the line); set it from the review UI so `minDuration` constraints
   * can be checked. When absent, `minDuration` is skipped rather than guessed.
   */
  durationMinutes?: number;
  /** The raw source line. */
  raw?: string;
  /**
   * Leistungsdatum (treatment date) as ISO `YYYY-MM-DD`. Set from the per-line
   * date prefix on Sammelrechnungen. `null` when not stated on the line.
   * The BRE always uses the treatment date, not the invoice date, for year
   * assignment. Also used to scope `session`/`day` frequency constraints
   * correctly across multi-date invoices.
   */
  treatmentDate: string | null;
  /**
   * Fee schedule this position was validated against (GOÄ / GOZ / GOT).
   * Each position on a mixed invoice (e.g. GOZ + GOÄ) carries its own schedule.
   */
  feeSchedule: FeeScheduleId;
  /**
   * Non-fee-schedule category for Sammelpositionen extracted without a Ziffer —
   * currently only `'Material-/Laborkosten'` (§9-GOZ practice-lab summary line).
   * The review UI maps this straight onto the row's `goae_category`. `null`/absent
   * for ordinary fee-schedule positions. See {@link RawPosition.nonScheduleCategory}.
   */
  nonScheduleCategory?: GoaeCategory | null;
  /** See {@link RawPosition.sourceLineIndex}. */
  sourceLineIndex?: number;
}

/** The type of cross-invoice rule a {@link ConstraintViolation} reports. */
export type ConstraintViolationType =
  | 'excludes' // excludes + mutualExclusion (incompatible numbers)
  | 'requires'
  | 'componentOf'
  | 'maxFrequency'
  | 'maxAmount'
  | 'minDuration'
  | 'ageLimit';

/** A whole-invoice constraint violation, citing the applied legal rule. */
export interface ConstraintViolation {
  type: ConstraintViolationType;
  /** Human-readable German explanation. */
  message: string;
  /** Quoted legal wording of the applied rule (`sourceText`). */
  sourceText: string;
  /** `constraintGroups` id, when the rule is a group rule. */
  ruleId?: string;
  /** Normalised Ziffern involved in the violation. */
  ziffern: string[];
  /** Indices into {@link ParsedInvoice.positions} involved. */
  positionIndices: number[];
}

/** Extra information the whole-invoice validation needs beyond the positions. */
export interface ValidationContext {
  /** Patient age in years at treatment time — required to check `ageLimit`. */
  patientAgeYears?: number;
}

/** The fully parsed and validated invoice. */
export interface ParsedInvoice {
  /** Which schedule the positions were validated against. */
  feeSchedule: FeeScheduleId;
  /** Invoice date as ISO `YYYY-MM-DD`, or null when none was found. */
  invoiceDate: string | null;
  /**
   * Zahlungsziel as ISO `YYYY-MM-DD`, or null when the invoice states none
   * (the review UI then prefills `invoiceDate` + the default term).
   * See {@link extractPaymentDueDate}.
   */
  paymentDueDate: string | null;
  invoiceNumber: string | null;
  providerName: string | null;
  positions: ParsedPosition[];
  /** Cross-number constraint violations over the whole invoice. */
  violations: ConstraintViolation[];
  /** Sum of all line amounts, EUR. */
  totalAmount: number;
  /**
   * Total printed on the invoice, EUR, or null when none was found. Differs from
   * {@link totalAmount} when a line is missing or misread, or when the invoice
   * deducts something below the positions. See {@link extractPrintedTotal}.
   */
  printedTotal: number | null;
}

// ---------------------------------------------------------------------------
// Number / Ziffer helpers
// ---------------------------------------------------------------------------

/**
 * Parses a German-formatted number ("1.234,56", "10,72", "2,3"). A lone dot is
 * read as a thousands separator only when it groups exactly three trailing
 * digits ("1.234"), otherwise as a decimal point ("10.72").
 */
export function parseGermanNumber(input: string): number {
  let s = input.trim().replace(/[€\s]/g, '');
  if (s === '') return NaN;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (hasComma) {
    s = s.replace(',', '.');
  } else if (hasDot) {
    const parts = s.split('.');
    const last = parts[parts.length - 1] ?? '';
    if (parts.length > 1 && last.length === 3) {
      s = parts.join('');
    }
  }
  return Number(s);
}

/**
 * Normalises a Ziffer for lookup: strips leading zeros from the numeric part
 * and lower-cases a letter suffix, so "0001" and "1" match and "1829A" finds
 * "1829a" (see docs/data-format.md §4).
 */
export function normalizeZiffer(ziffer: string): string {
  return ziffer
    .trim()
    .toLowerCase()
    .replace(/^0+(?=\d)/, '');
}

/** §5/§10 paragraph reference per schedule, for flag messages. */
function lawRef(schedule: FeeScheduleId): string {
  return schedule === 'GOT' ? '§10 GOT' : `§5 ${schedule}`;
}

/**
 * Keywords in a position's description that indicate Auslagenersatz nach §10
 * GOÄ — actual-cost expense reimbursement (typically Porto/Versandkosten) —
 * rather than a billed medical service.
 */
const AUSLAGENERSATZ_RE =
  /\b(porto\w*|versand\w*|verpackung\w*|postgeb(?:ü|ue)hren?|frachtkosten)\b/i;

/**
 * Detects whether a position's description indicates §10 GOÄ Auslagenersatz
 * (e.g. Porto-/Versandkosten), used to default a position's `goae_category`
 * to `'Auslagenersatz'` on import; always overridable by the user, since not
 * every invoice spells these out the same way.
 */
export function isAuslagenersatzDescription(description: string | null | undefined): boolean {
  return !!description && AUSLAGENERSATZ_RE.test(description);
}

/** German label for a {@link ConstraintScope}, for violation messages. */
function scopeLabel(scope: string): string {
  switch (scope) {
    case 'session':
      return 'je Sitzung';
    case 'day':
      return 'je Behandlungstag';
    case 'case':
      return 'im Behandlungsfall';
    case 'occasion':
      return 'je Inanspruchnahme';
    case 'year':
      return 'je Jahr';
    case 'lifetime':
      return 'je Lebenszeit';
    default:
      return `je ${scope}`;
  }
}

// ---------------------------------------------------------------------------
// Field extraction
// ---------------------------------------------------------------------------

/** A German date (`DD.MM.YY[YY]`); groups: day · month · year. */
const GERMAN_DATE_SRC = String.raw`(\d{1,2})\.(\d{1,2})\.(\d{2,4})`;
/** {@link GERMAN_DATE_SRC} without its groups, for embedding in a larger match. */
export const GERMAN_DATE_PLAIN_SRC = GERMAN_DATE_SRC.replace(/[()]/g, '');

/** Any German date, readable or not: {@link dateFromMatch} decides. */
const ANY_DATE_RE = new RegExp(GERMAN_DATE_SRC, 'g');
const LABELLED_DATE_RE = new RegExp(
  String.raw`(?:Rechnungsdatum|Rechnungs-?datum|Datum|vom)\D{0,12}(${GERMAN_DATE_PLAIN_SRC})`,
  'i',
);
const INVOICE_NO_RE =
  /(?:Rechnungs-?\s?(?:nummer|nr)|Rechnung\s+Nr|Beleg-?nr|Re-?Nr)\.?\s*(?::\s*)?([A-Za-z0-9][A-Za-z0-9\-/.]*)/gi;
const PROVIDER_RE =
  /\b(?:Dr\.?\s?med\.?|Dr\.|Prof\.|Praxis(?:gemeinschaft)?|Gemeinschaftspraxis|MVZ|Zahnarzt|Zahnärztin|Tierarzt|Tierärztin|Tierklinik|Klinik|Klinikum)\b/i;

/**
 * A birth date, as printed next to the patient's name ("*24.08.2013", "geb. am …").
 * It is never the Rechnungsdatum, however the label reads ("Geburts**datum**").
 */
const BIRTH_DATE_RE = new RegExp(
  String.raw`(?:\*[ \t]?|\bgeb(?:urtsdatum|urtstag|oren|\.)?(?:-?\s?datum)?(?:\s+am)?[\s:.]*)${GERMAN_DATE_PLAIN_SRC}`,
  'gi',
);

/**
 * ISO `YYYY-MM-DD` from a {@link GERMAN_DATE_SRC} match; null without a match and for
 * one that names no real day. OCR drops and swaps digits ("24.08.201 3", "31.02.2026"):
 * such a date is unknown, never an error that ends the whole scan.
 */
function dateFromMatch(match: RegExpMatchArray | null): string | null {
  const [, day, month, year] = match ?? [];
  if (!day || !month || !year || !/^(?:19|20)?\d{2}$/.test(year)) return null;
  const date = new Date(
    year.length === 2 ? 2000 + Number(year) : Number(year),
    Number(month) - 1,
    Number(day),
  );
  // `Date` rolls an impossible day over into the next month.
  if (date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return null;
  return toIsoDate(date);
}

/** The first readable date in the text, or null. */
function firstDate(text: string): string | null {
  for (const match of text.matchAll(ANY_DATE_RE)) {
    const date = dateFromMatch(match);
    if (date) return date;
  }
  return null;
}

/**
 * Billing services (e.g. DZR) print instructional boilerplate like "bitte
 * unbedingt Rechnungs-Nr. angeben." before the real number, so the first
 * label match isn't reliable — scan every match and take the first whose
 * candidate contains a digit, then strip a trailing sentence period (#252).
 */
function extractInvoiceNumber(text: string): string | null {
  for (const match of text.matchAll(INVOICE_NO_RE)) {
    const candidate = match[1];
    if (candidate && /\d/.test(candidate)) {
      return candidate.replace(/\.$/, '');
    }
  }
  return null;
}

/**
 * Lines carrying a Zahlungsziel keyword. Used to keep the unlabelled
 * invoice-date fallback in {@link extractInvoiceFields} from mistaking a due date
 * for the Rechnungsdatum when the invoice prints the payment terms first.
 */
const DUE_LABEL_RE =
  /Zahlungsziel|Zahlungstermin|Zahlungsfrist|Zahlungsbedingungen|Fälligkeit|fällig|zahlbar|zu\s+zahlen\s+bis|überweisen/i;

/** Extracts the header fields (date, number, provider) from invoice text. */
export function extractInvoiceFields(text: string): {
  invoiceDate: string | null;
  invoiceNumber: string | null;
  providerName: string | null;
} {
  const dated = text.replace(BIRTH_DATE_RE, ' ');
  const labelledDate = LABELLED_DATE_RE.exec(dated)?.[1];
  // Without a readable labelled Rechnungsdatum, fall back to the first date anywhere
  // in the text — but skip lines that state a Zahlungsziel, whose date is not the
  // invoice date (issue #288).
  const fallbackScope = dated
    .split(/\r?\n/)
    .filter((l) => !DUE_LABEL_RE.test(l))
    .join('\n');
  const invoiceDate =
    (labelledDate ? firstDate(labelledDate) : null) ?? firstDate(fallbackScope) ?? firstDate(dated);

  const invoiceNumber = extractInvoiceNumber(text);

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const providerName = lines.find((l) => PROVIDER_RE.test(l)) ?? lines[0] ?? null;

  return { invoiceDate, invoiceNumber, providerName };
}

// ---------------------------------------------------------------------------
// Zahlungsziel (payment due date, issue #288)
// ---------------------------------------------------------------------------

/**
 * A stated due **date**: a Zahlungsziel label followed by a German date. `[^\d\n]`
 * spans the gap so a label at the end of one line still reaches the date on the
 * next (OCR breaks these lines freely) while never skipping over another number.
 */
const DUE_DATE_RE = new RegExp(
  String.raw`(?:Zahlungsziel|Zahlungstermin|Fälligkeit(?:sdatum)?|fällig\s+(?:am|bis)|zahlbar\s+bis(?:\s+zum)?|Zahlung\s+bis(?:\s+zum)?|zu\s+zahlen\s+bis(?:\s+zum)?|(?:Überweisung|überweisen)[^\d\n]{0,20}?bis(?:\s+zum)?)[^\d\n]{0,20}(${GERMAN_DATE_PLAIN_SRC})`,
  'i',
);

/**
 * A stated payment **term** in days, e.g. "Fällig zahlbar 14 Tage ab
 * Rechnungsdatum", "zahlbar innerhalb von 30 Tagen ohne Abzug", "Zahlungsziel:
 * 14 Tage", "30 Tage netto". `[^\d\n]{0,30}` keeps the label and the number on
 * the same line and stops the match from jumping across an unrelated figure.
 */
const DUE_TERM_RE =
  /(?:Zahlungsziel|Zahlungsfrist|Zahlungsbedingungen|zahlbar|fällig|Zahlung|überweisen)[^\d\n]{0,30}(\d{1,3})\s*(?:Kalender)?tage?n?\b/i;

/**
 * The invoice text reduced to the lines outside the position block — issue #288
 * requires the Zahlungsziel to come from outside the positions.
 *
 * Dropped are the position lines themselves plus the Leistungsdaten that belong
 * to them: a date-only or date-prefixed line **inside** the position block, or one
 * that directly introduces a position (the Sammelrechnung convention of printing
 * a block's date on its own line above it). A bare date in the header or footer is
 * kept — there it is a due-date candidate, not a treatment date.
 */
function nonPositionLines(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const isPosition = lines.map((l) => parsePositionLine(l) !== null);
  const firstPosition = isPosition.indexOf(true);
  const lastPosition = isPosition.lastIndexOf(true);

  return lines.filter((line, i) => {
    if (isPosition[i]) return false;
    const carriesDate = BARE_DATE_RE.test(line) || DATE_PREFIX_RE.test(line);
    if (!carriesDate) return true;
    const insideBlock = firstPosition !== -1 && i > firstPosition && i < lastPosition;
    return !insideBlock && isPosition[i + 1] !== true;
  });
}

/**
 * How far after the invoice date an unlabelled date may sit and still be read as
 * a Zahlungsziel. Generous enough for a Ratenzahlung hint, tight enough to rule
 * out a validity date ("Rezept gültig bis") a year out.
 */
const MAX_PLAUSIBLE_TERM_DAYS = 180;

/**
 * Extracts the Zahlungsziel from invoice text (issue #288), searching **only
 * outside the positions** ({@link nonPositionLines}). In order of confidence:
 *
 *  1. an explicitly labelled date ("Zahlbar bis 15.08.2026"),
 *  2. a labelled term in days ("zahlbar innerhalb 14 Tagen") counted from
 *     `invoiceDate`,
 *  3. otherwise, the earliest unlabelled date that lies after `invoiceDate` and
 *     within {@link MAX_PLAUSIBLE_TERM_DAYS} — invoices often print the due date
 *     without a keyword the OCR preserved.
 *
 * Returns null when nothing plausible is found; the caller then falls back to
 * `invoiceDate` + the configured default term. "Sofort fällig" is deliberately
 * *not* treated as a due date: Verzug only starts 30 days after the invoice, so
 * such an invoice keeps the default term.
 */
export function extractPaymentDueDate(text: string, invoiceDate: string | null): string | null {
  const lines = nonPositionLines(text);
  const scope = lines.join('\n');

  const labelled = DUE_DATE_RE.exec(scope);
  const dueDate = labelled?.[1] ? firstDate(labelled[1]) : null;
  if (dueDate) return dueDate;

  if (!invoiceDate) return null;

  const term = DUE_TERM_RE.exec(scope);
  const termDays = term?.[1] ? Number(term[1]) : null;
  if (termDays !== null && termDays > 0 && termDays <= MAX_PLAUSIBLE_TERM_DAYS) {
    return addDaysIso(invoiceDate, termDays);
  }

  // Unlabelled fallback: the earliest plausible future date on the sheet.
  let earliest: string | null = null;
  for (const line of lines) {
    for (const match of line.matchAll(ANY_DATE_RE)) {
      const iso = dateFromMatch(match);
      if (!iso) continue;
      const offset = daysUntilDue(iso, invoiceDate);
      if (offset <= 0 || offset > MAX_PLAUSIBLE_TERM_DAYS) continue;
      if (earliest === null || iso < earliest) earliest = iso;
    }
  }
  return earliest;
}

const ORTHODONTIST_RE = /\bKieferorthop(?:äde|ädin|ädisch|ädie)\w*\b|\bKFO\b/i;
/**
 * No leading `\b`: German compounds concatenate freely (Fach-, Kassen-,
 * Vertrags-zahnarzt), so matching the "zahnarzt"/"zahnärzt" stem anywhere
 * catches them without enumerating every prefix — the stem never occurs as
 * an accidental substring of an unrelated word.
 */
const DENTIST_RE =
  /Zahnarzt\w*|Zahnärzt\w*|Zahnklinik\w*|Zahnheilkunde|Mundheilkunde|Kieferheilkunde/i;
const HOSPITAL_RE = /\b(?:Krankenhaus|Klinikum|Klinik)\b/i;

/**
 * Guesses the invoice's provider type from OCR text (issues #183/#224):
 * checked in order of specificity so "kieferorthopädische Zahnarztpraxis"
 * resolves to the more specific orthodontist match. Used to preselect the
 * `providerType` header field and, from that, the primary fee schedule
 * (`GOZ` for `zahnarzt`/`kieferorthopaede`, `GOÄ` otherwise) — replacing the
 * removed pre-scan Gebührenordnung dropdown. `'sonstiges'` is never
 * auto-detected; it stays a manual-only catch-all, as today.
 */
export function detectProviderType(text: string): ProviderType {
  if (ORTHODONTIST_RE.test(text)) return 'kieferorthopaede';
  if (DENTIST_RE.test(text)) return 'zahnarzt';
  if (HOSPITAL_RE.test(text)) return 'krankenhaus';
  return 'arzt';
}

// ---------------------------------------------------------------------------
// Printed invoice total
// ---------------------------------------------------------------------------

/**
 * A EUR amount with decimals ("107,40", "1.234,56", OCR's "107.40"). The lookahead
 * rejects the head of a date ("14.08.2026") and a percentage ("19,00 %").
 */
const TOTAL_AMOUNT_SRC = String.raw`((?:\d{1,3}(?:\.\d{3}){1,2}|\d{1,6})[.,]\d{2})(?!\d|[.,]\d|\s?%)`;

/**
 * Labels of the invoice total, most specific first. "Gesamtbetrag" ranks below
 * "Rechnungsbetrag" because dental invoices also use it for the Honorar and the
 * Material-/Laborkosten block; the amount to pay ranks below both because it may
 * already be reduced by an advance payment. "Summe" and "Gesamt" only count at the
 * start of a line and directly before the amount, which leaves out
 * "Zwischensumme", "Summe Seite 1" and "Summe GOÄ". Every gap is bounded, so the
 * scan stays linear (CodeQL js/polynomial-redos).
 */
const PRINTED_TOTAL_RES = [
  String.raw`(?<!\p{L})(?:Rechnungs-?(?:end)?betrag|Rechnungssumme|Endbetrag|Endsumme)\b[^\d\n]{0,40}`,
  String.raw`(?<!\p{L})(?:Gesamtbetrag|Gesamtsumme)\b[^\d\n]{0,40}`,
  String.raw`(?<!\p{L})(?:Zahlbetrag|Zahlungsbetrag|Überweisungsbetrag|Forderungsbetrag|Gesamtforderung|zu (?:zahlen|überweisen)(?:der Betrag)?)\b[^\d\n]{0,40}`,
  String.raw`^(?:Summe|Gesamt|Insgesamt|Total)\b[\s:=€EUR]{0,20}`,
].map((label) => new RegExp(label + TOTAL_AMOUNT_SRC, 'giu'));

/**
 * Extracts the total the invoice prints, or null when no labelled amount is found
 * — never the sum of the positions, which is what it is compared against. Among
 * the matches of the most specific label the **last** one wins: page totals and
 * partial sums come before the invoice total.
 */
export function extractPrintedTotal(text: string): number | null {
  const lines = joinContinuationLines(numberLines(linesBeforeBeleg(text.split(/\r?\n/)))).map((l) =>
    l.text.trim(),
  );
  for (const re of PRINTED_TOTAL_RES) {
    let total: number | null = null;
    for (const line of lines) {
      for (const match of line.matchAll(re)) {
        const amount = parseGermanNumber(match[1]!);
        if (amount > 0) total = amount;
      }
    }
    if (total !== null) return total;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Position extraction
// ---------------------------------------------------------------------------

/**
 * Optional treatment date that some invoices print at the start of each line,
 * e.g. "07.05.24 Ä1 Beratung …". Groups: day · month · year.
 */
const DATE_PREFIX_RE = new RegExp(String.raw`^\s*${GERMAN_DATE_SRC}\s+`);

/**
 * A line that consists solely of a date — some invoices (Sammelrechnungen)
 * print the Leistungsdatum once, on its own line, before the block of
 * positions it applies to, rather than as a per-line prefix. Groups: day ·
 * month · year.
 */
const BARE_DATE_RE = new RegExp(String.raw`^\s*${GERMAN_DATE_SRC}\s*$`);

/**
 * One FDI tooth-region token (§10 Abs. 2 Nr. 5 GOZ Zahnangaben) that can
 * never be a Gebührenziffer: a hyphenated range (`16-26`) and/or ends on a
 * comma/semicolon list separator (`16,` / `16,17,`) — real Ziffern never
 * contain a hyphen and never end on a separator, so any token matching this
 * is unambiguously a Zahnangabe, not a billing number (issue #250).
 */
const TOOTH_TOKEN_SRC = String.raw`\d{1,2}(?:[-,;]\d{1,2})+[,;]?|\d{1,2}[,;]`;

/**
 * A Ziffer, preceded by an optional region tag (OK/UK for upper/lower jaw), a
 * repeated run of unambiguous FDI tooth-region tokens ({@link TOOTH_TOKEN_SRC})
 * and an optional schedule-prefix letter. Group 1 captures the tooth-region
 * text (empty string when absent). Group 2 captures the prefix letter
 * (Ä→GOÄ, Z→GOZ, A as OCR variant of Ä). Group 3 captures the billing
 * number. The trailing negative lookahead rejects a match where the digits
 * are themselves the start of a hyphen/comma/semicolon-joined run (e.g. the
 * "36" in a wrapped "36-46 …" continuation line) — such a token was already
 * offered to the tooth-token run above and rejecting it here, rather than
 * letting the Ziffer group fall back to a partial match, keeps the line
 * unparseable so it is left for the continuation-join to re-attach instead.
 */
const ZIFFER_RE = new RegExp(
  String.raw`^\s*(?:(?:OK|UK)\s+)?((?:(?:${TOOTH_TOKEN_SRC})\s+)*)([ÄAZ]\s*)?(\d{1,5}[a-zA-Z]?)\b(?![-,;]\d)`,
);

/**
 * Lightweight re-application of the schedule-prefix + Ziffer pattern (no
 * tooth-token/region handling), used by the Tabellen-Lookahead in
 * {@link parsePositionLine} to test the token immediately following a
 * bare-tooth-number candidate.
 */
const NEXT_ZIFFER_RE = /^\s*([ÄAZ]\s*)?(\d{1,5}[a-zA-Z]?)\b/;

/**
 * Whether `ziffer` is a plausible bare FDI tooth number, per the real
 * quadrant-based scheme: permanent teeth `11–18`/`21–28`/`31–38`/`41–48`
 * (quadrant digit 1–4, tooth digit 1–8), deciduous teeth
 * `51–55`/`61–65`/`71–75`/`81–85` (quadrant digit 5–8, tooth digit 1–5) — a
 * contiguous `11–48`/`51–85` range check would also accept non-existent
 * numbers like `20`/`30`/`60`/`70`/`80`, several of which are real GOÄ
 * Ziffern (PR #256 review). Used by the Tabellen-Lookahead to decide whether
 * a bare numeric token (no hyphen/comma to strip on its own, e.g. "16" in
 * "16 0065 …") is worth checking against the next token before accepting it
 * as the Ziffer (issue #250).
 */
function isPlausibleFdiTooth(ziffer: string): boolean {
  if (!/^\d{2}$/.test(ziffer)) return false;
  const quadrant = Number(ziffer[0]);
  const tooth = Number(ziffer[1]);
  if (quadrant >= 1 && quadrant <= 4) return tooth >= 1 && tooth <= 8;
  if (quadrant >= 5 && quadrant <= 8) return tooth >= 1 && tooth <= 5;
  return false;
}

/**
 * Resolves whether `ziffer` is a known billing number in the active fee
 * schedule table — the Tabellen-Lookahead (issue #250) uses this to decide
 * whether a bare numeric token should be read as a tooth number instead of a
 * Ziffer. `schedule` is the schedule detected from a prefix letter on the
 * candidate token, if any, else `null` for "use the caller's default table".
 */
export type ZifferKnownCheck = (ziffer: string, schedule: FeeScheduleId | null) => boolean;

/** Schedule a line's prefix letter stands for (`Ä`, or its OCR variant `A`; `Z`). */
function scheduleForPrefix(letter: string | undefined): FeeScheduleId | null {
  if (letter === 'Ä' || letter === 'A') return 'GOÄ';
  return letter === 'Z' ? 'GOZ' : null;
}

/** A standalone currency symbol, which OCR often splits off the amount. */
const CURRENCY_TOKEN_RE = /^[€$]$|^EUR$/i;

interface NumericToken {
  value: number;
  /** Token carried an explicit quantity marker ("x" / "×"). */
  isQuantityMarker: boolean;
  /** Token had no decimal separator. */
  integer: boolean;
}

function parseNumericToken(token: string): NumericToken | null {
  let s = token.trim().replace(/€/g, '');
  let isQuantityMarker = false;
  if (/[x×]/i.test(s)) {
    isQuantityMarker = true;
    s = s.replace(/[x×]/gi, '');
  }
  if (s === '' || !/^\d[\d.,]*$/.test(s)) return null;
  const value = parseGermanNumber(s);
  if (Number.isNaN(value)) return null;
  return { value, isQuantityMarker, integer: !/[.,]/.test(s) };
}

/**
 * Index into `tokens` where the trailing run of numeric tokens begins,
 * scanning from the right (stops at the first non-numeric token);
 * `tokens.length` when there is none. Standalone currency symbols (€, EUR)
 * are skipped — OCR often separates "26,14 €" into two tokens, and the €
 * would otherwise break the run.
 */
function trailingNumericRunStart(tokens: string[]): number {
  let idx = tokens.length;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (token === undefined) break;
    if (CURRENCY_TOKEN_RE.test(token)) continue;
    if (!parseNumericToken(token)) break;
    idx = i;
  }
  return idx;
}

/** The parsed tokens of the trailing numeric run, without currency symbols. */
function trailingNumericTokens(tokens: string[]): NumericToken[] {
  return tokens
    .slice(trailingNumericRunStart(tokens))
    .filter((token) => !CURRENCY_TOKEN_RE.test(token))
    .map((token) => parseNumericToken(token)!);
}

/**
 * Whether `tokens`' trailing numeric run resolves a real Faktor + Betrag
 * pair — both carrying an explicit decimal separator, the way German
 * invoices always print them. Rules out numeric boilerplate that happens to
 * end in several bare integers (IBAN/account/page-number fragments like
 * "IBAN: DE45 3006 0601 0001 6832 68" or "IK-Nummer: 2208 100 11").
 */
function hasDecimalAmountPair(tokens: string[]): boolean {
  const core = trailingNumericTokens(tokens).filter((token) => !token.isQuantityMarker);
  const amountTok = core[core.length - 1];
  const factorTok = core[core.length - 2];
  return !!amountTok && !!factorTok && !amountTok.integer && !factorTok.integer;
}

/**
 * Parses one line into a {@link RawPosition}, or null if it is not one.
 *
 * `isKnownZiffer`, when given, drives the Tabellen-Lookahead (issue #250):
 * a bare tooth number has no separator to strip on its own (e.g.
 * "16 0065 …"), so it is provisionally read as the Ziffer; it is only
 * reinterpreted as a Zahnangabe when the *next* token resolves as a known
 * Ziffer in the active table — "16" is itself a valid GOÄ Ziffer, so in
 * doubt the provisional reading stands.
 */
export function parsePositionLine(
  line: string,
  isKnownZiffer?: ZifferKnownCheck,
): RawPosition | null {
  // Extract and strip a leading treatment date (e.g. "07.05.24 ").
  const dateM = DATE_PREFIX_RE.exec(line);
  const treatmentDate = dateFromMatch(dateM);
  const stripped = dateM ? line.slice(dateM[0].length) : line;

  const zm = ZIFFER_RE.exec(stripped);
  let toothLabel = zm?.[1]?.trim() || null;
  const prefixLetter = zm?.[2]?.trim(); // 'Ä', 'A', 'Z' or undefined
  let ziffer = zm?.[3];
  let matchLength = zm ? zm[0].length : 0;

  let detectedSchedule = scheduleForPrefix(prefixLetter);

  if (zm && ziffer && isKnownZiffer && isPlausibleFdiTooth(ziffer)) {
    const rest = stripped.slice(matchLength);
    const nm = NEXT_ZIFFER_RE.exec(rest);
    const nextZiffer = nm?.[2];
    if (nm && nextZiffer) {
      // A bare quantity/factor integer (1–2 digits) can also resolve as a
      // known Ziffer (e.g. GOÄ "2", "11") on a line whose Leistungslegende
      // OCR dropped — a real billing number printed after a Zahnangabe runs
      // at least three digits (GOZ prints them zero-padded to four, e.g.
      // "0065"/"2030"), and one glued straight onto a decimal separator
      // ("1,8" truncated to "1") is the head of a Faktor/Betrag, not a
      // Ziffer. Excluding both keeps the lookahead from misfiring on a
      // description-less line (PR #256 review).
      const nextDigits = nextZiffer.replace(/[a-zA-Z]$/, '');
      const looksLikeScheduleCode =
        nextDigits.length >= 3 && !/^[.,]\d/.test(rest.slice(nm[0].length));
      const nextSchedule = scheduleForPrefix(nm[1]?.trim()) ?? detectedSchedule;
      if (looksLikeScheduleCode && isKnownZiffer(nextZiffer, nextSchedule)) {
        toothLabel = [toothLabel, ziffer].filter(Boolean).join(' ');
        ziffer = nextZiffer;
        detectedSchedule = nextSchedule;
        matchLength += nm[0].length;
      }
    }
  }

  // No Ziffer match (e.g. OCR lost the leading number to a column-layout
  // issue): fall through and try the line unanchored, using every token —
  // the guard below only accepts it if it still resolves a real Faktor +
  // Betrag pair, so `ziffer: ''` never fires on stray text.
  const tokens = (zm ? stripped.slice(matchLength) : stripped).split(/\s+/).filter(Boolean);

  // Gather the maximal trailing run of numeric tokens (stops at the first word,
  // so description text before the numbers is captured).
  const trailingStartIdx = trailingNumericRunStart(tokens);
  const trailing = trailingNumericTokens(tokens);

  // Descriptive words before the trailing numeric run — what the printer put
  // between the Ziffer and the amounts (Leistungslegende on the invoice line).
  // A stripped tooth-region label (Zahnangabe) is kept by prepending it here
  // so the review UI still shows it, even though it is no longer the Ziffer.
  const descTokens = tokens.slice(0, trailingStartIdx);
  const ocrDescription =
    [toothLabel, descTokens.length > 0 ? descTokens.join(' ').trim() : null]
      .filter(Boolean)
      .join(' ') || null;

  const explicitQty = trailing.find((t) => t.isQuantityMarker);
  const core = trailing.filter((t) => !t.isQuantityMarker);
  // A position line needs at least a factor and an amount.
  const amountTok = core[core.length - 1];
  const factorTok = core[core.length - 2];
  if (!amountTok || !factorTok) return null;
  // Without a Ziffer, only accept the line when both amount and factor carry
  // an explicit decimal separator — German invoices always print Faktor and
  // Betrag that way, which is what rules out boilerplate that happens to end
  // in two bare integers ("IK-Nummer: 2208 100 11", account/page numbers).
  if (!zm && (amountTok.integer || factorTok.integer)) return null;

  let quantity = 1;
  let multiplier: number;

  if (!explicitQty && factorTok.integer && core.length >= 3 && !core[0]?.integer) {
    // Column order "Faktor Anzahl Betrag": the factor slot holds a whole integer
    // and the value before it is a non-integer (the actual multiplier). This is
    // common in GOÄ/GOZ invoices that print Factor before Quantity.
    quantity = factorTok.value;
    multiplier = core[core.length - 3]!.value;
  } else {
    // Standard column order "[Anzahl] Faktor Betrag".
    if (explicitQty) {
      quantity = explicitQty.value;
    } else if (core.length >= 3) {
      const qtyTok = core[0];
      if (qtyTok?.integer) quantity = qtyTok.value;
    }
    multiplier = factorTok.value;
  }

  return {
    ziffer: ziffer ?? '',
    quantity,
    multiplier,
    chargedAmount: amountTok.value,
    raw: line.trim(),
    ocrDescription,
    treatmentDate,
    detectedSchedule,
  };
}

/**
 * A "bare-number" line consists only of numbers (with optional currency suffix)
 * — OCR sometimes wraps the amount, or both factor and amount, onto the next
 * line when the description is long. Matches "17,43 €", "1,00 1,46 €", etc.
 */
const BARE_NUMBER_RE = /^\s*\d[\d.,]*(?:\s+\d[\d.,]*)*\s*(?:(?:[€$]|EUR)\s*)?$/i;

/**
 * A line as seen by the parser: possibly joined from several text lines, whose
 * indices it keeps — the head line (the one the join started on) first.
 */
interface SourceLine {
  text: string;
  sources: number[];
}

/** Wraps raw text lines as {@link SourceLine}s. */
function numberLines(lines: string[]): SourceLine[] {
  return lines.map((text, i) => ({ text, sources: [i] }));
}

/**
 * Joins lines where OCR has wrapped the amount onto its own line: e.g.
 * ```
 * Ä1 Beratung, auch mittels Fernsprecher 2,3000 1
 * 10.72
 * ```
 * becomes a single line before `parsePositionLine` sees it.
 */
function joinContinuationLines(lines: SourceLine[]): SourceLine[] {
  const result: SourceLine[] = [];
  for (const line of lines) {
    // A bare date (e.g. a Sammelrechnung's Leistungsdatum on its own line)
    // is also just digits and dots, so it would otherwise match
    // BARE_NUMBER_RE and get fused onto the preceding line as if it were a
    // wrapped amount — excluded so it survives as its own line.
    const previous = result[result.length - 1];
    if (previous && BARE_NUMBER_RE.test(line.text) && !BARE_DATE_RE.test(line.text)) {
      previous.text += ' ' + line.text.trim();
      previous.sources.push(...line.sources);
    } else {
      result.push({ text: line.text, sources: [...line.sources] });
    }
  }
  return result;
}

/**
 * Whether `line` can stand on its own as a position line: it starts with a
 * Ziffer, or its own trailing run already resolves a Faktor + Betrag pair
 * (see {@link hasDecimalAmountPair}).
 */
function standsAlone(line: string): boolean {
  if (ZIFFER_RE.test(line)) return true;
  // A §9-GOZ practice-lab summary line carries only a single amount (no
  // Faktor+Betrag pair), so it would otherwise be mistaken for a wrapped
  // description continuation and merged into the position above it.
  if (matchMaterialLaborSummary(line)) return true;
  return hasDecimalAmountPair(line.split(/\s+/).filter(Boolean));
}

/**
 * Upper bound on how many consecutive lines a single merge may absorb.
 * Every genuine wrapped Leistungslegende observed in practice is 1–2 lines;
 * a page footer followed by the next page's letterhead/column headers is
 * far longer, so a run past this length is boilerplate, not a continuation.
 */
const MAX_PENDING_CONTINUATION_LINES = 3;

/**
 * Merges wrapped Leistungslegende lines into the position above them.
 * Printers wrap a long description across several rows, printing the Ziffer
 * and amounts only on the first row: the following row(s) carry no Ziffer
 * and no amount of their own, so they don't parse as anything and would
 * otherwise vanish. A run of such lines is spliced into the *previous*
 * standalone line's tokens, right before its own trailing numeric run (so
 * the amount stays last), but only once a *later* standalone line proves the
 * run sat between two real position lines, and only up to
 * {@link MAX_PENDING_CONTINUATION_LINES} — a run trailing the last position
 * on a page (footer text, "Bitte wenden!", IBAN…, the next page's repeated
 * letterhead) is left unmerged, same as today, rather than risking
 * boilerplate glued onto that position. A standalone date line
 * ({@link BARE_DATE_RE}) is always its own boundary — a Sammelrechnung's
 * per-block date header must never be bridged into an unrelated merge.
 */
function joinDescriptionContinuations(lines: SourceLine[]): SourceLine[] {
  const result: SourceLine[] = [];
  let pending: SourceLine[] = [];

  for (const { text, sources } of lines) {
    const line = { text: text.trim(), sources };
    const isDateBoundary = BARE_DATE_RE.test(line.text);
    if (isDateBoundary || standsAlone(line.text) || result.length === 0) {
      if (
        !isDateBoundary &&
        pending.length > 0 &&
        pending.length <= MAX_PENDING_CONTINUATION_LINES
      ) {
        const prev = result[result.length - 1]!;
        const prevTokens = prev.text.split(/\s+/).filter(Boolean);
        const idx = trailingNumericRunStart(prevTokens);
        prev.text = [
          ...prevTokens.slice(0, idx),
          ...pending.map((l) => l.text),
          ...prevTokens.slice(idx),
        ].join(' ');
        prev.sources.push(...pending.flatMap((l) => l.sources));
      }
      pending = [];
      result.push(line);
    } else {
      pending.push(line);
    }
  }
  // Anything still pending here trails the last standalone line with nothing
  // valid after it — deliberately left unmerged (see doc comment above).
  return result;
}

/**
 * Marks the start of an Eigenlabor-/Materialbeleg (BEB/BEL practice-lab receipt)
 * attached to a dental/orthodontic invoice: an "nur zur Information" annex whose
 * amounts are already contained in the invoice total via the §9-GOZ summary line.
 * Everything from such a marker to the end of the document must **not** be parsed
 * as GOZ positions — its lines carry no Steigerungsfaktor and its BEB/BEL numbers
 * collide with the GOZ Nummernraum (they'd otherwise become pseudo `unknown_ziffer`
 * positions, the Einzelpreis misread as a Faktor). Case-insensitive, OCR-tolerant.
 * The §9 summary line itself mentions "Praxislaborbeleg" but is caught earlier by
 * {@link matchMaterialLaborSummary} so it is never treated as a section marker.
 */
const BELEG_SECTION_MARKER_RE =
  /eigenlabor|materialbeleg|praxislaborbeleg|anlage\s+zu\s+r(?:g|ech)|beleg\s+dient\s+nur|nur\s+(?:zur?|für)\s+(?:ihrer?\s+)?information/i;

/** Whether `line` starts an Eigenlabor-/Materialbeleg section (see {@link BELEG_SECTION_MARKER_RE}). */
export function isBelegSectionMarker(line: string): boolean {
  return BELEG_SECTION_MARKER_RE.test(line);
}

/**
 * The §9-GOZ practice-lab expense summary line the main invoice prints as a single
 * total (e.g. `Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91`). Spellings
 * vary ("nach"/"gemäß"/"gem.", optional "Abs. n", "gemäß Praxislaborbeleg",
 * "gemäß beiliegendem Beleg", with/without a colon). The §-sign is optional (OCR
 * frequently drops it). The amount is the **last** EUR amount on the line, so a
 * Belegnummer between "GOZ" and the total (`… gemäß Beleg Nr. 2026-042: 1.001,91`)
 * doesn't break the match. Returns that amount and the descriptive text preceding
 * it, or `null` when the line is not such a summary.
 */
// The optional §-sign carries its own trailing whitespace inside the group
// (`(?:§\s*)?`) rather than sitting between two independent `\s`-quantifiers —
// otherwise `\s+…\s*9` could split one run of spaces two ways and backtrack
// polynomially on a long space run (CodeQL ReDoS). Same shape for the optional
// `Abs. n`: every whitespace run is bounded by a literal (`Abs`, a digit, `GOZ`),
// so the regex stays linear. The amount is found by a separate global scan, not
// by an unbounded gap inside this regex.
const MATERIAL_LABOR_SUMMARY_RE =
  /Auslagen\s+(?:nach|gemäß|gem\.)\s+(?:§\s*)?9\s*(?:Abs\.\s*\d+\s*)?GOZ\b/i;

/**
 * All EUR amounts on a line ("104,50", "1.001,91"); used to pick the last one.
 * The lookbehind forbids a match from starting inside a longer digit run, so a
 * comma-less run ("9000…0") is scanned once instead of once per digit — without
 * it the global scan is quadratic on such input (CodeQL js/polynomial-redos).
 */
const EUR_AMOUNT_RE = /(?<![\d.,])\d[\d.]*,\d{2}/g;

export function matchMaterialLaborSummary(
  line: string,
): { amount: number; description: string } | null {
  const m = MATERIAL_LABOR_SUMMARY_RE.exec(line);
  if (!m) return null;
  // Last amount after the "Auslagen … GOZ" prefix — earlier digit runs (a
  // Belegnummer, an "Abs. 1") must not be mistaken for the total.
  const rest = line.slice(m.index + m[0].length);
  let last: RegExpMatchArray | null = null;
  for (const am of rest.matchAll(EUR_AMOUNT_RE)) last = am;
  if (!last) return null;
  const amount = parseGermanNumber(last[0]);
  if (Number.isNaN(amount)) return null;
  // Strip trailing ":"/whitespace with a char loop, not `/[:\s]+$/` — an
  // end-anchored quantifier re-scans the trailing run once per start position
  // on adversarial input (CodeQL js/polynomial-redos); the loop is linear.
  const rawDescription = m[0] + rest.slice(0, last.index);
  let end = rawDescription.length;
  while (end > 0 && /[:\s]/.test(rawDescription[end - 1]!)) end--;
  const description = rawDescription.slice(0, end).trim() || 'Auslagen nach §9 GOZ';
  return { amount, description };
}

/**
 * The raw lines of the invoice itself, truncated at the first Eigenlabor-/
 * Materialbeleg marker (but never at the §9 summary line, which also mentions
 * "Praxislaborbeleg"). Works on the raw lines so the marker isn't first merged
 * into a preceding position by the continuation joiner and thereby hidden from
 * this check.
 *
 * Deliberate v1 tradeoff (#259): truncation always runs to end of document —
 * there is no switch-back detection, because Beleg lines are line-locally
 * indistinguishable from Honorar lines (BEB/BEL numbers collide with the GOZ
 * Nummernraum, an Einzelpreis reads like a Faktor), so any resumption heuristic
 * would risk re-importing BEB/BEL pseudo-positions, which is worse than
 * over-cutting. Known failure mode: a generic marker such as "nur zur Information"
 * in a mid-invoice footer/hint text silently drops every following Honorar
 * position. Acceptable for single-invoice scans; revisit (switch-back detection or
 * a "n Zeilen verworfen" parser hint) if multi-document scans land.
 */
function linesBeforeBeleg(lines: string[]): string[] {
  const cutAt = lines.findIndex(
    (l) => isBelegSectionMarker(l) && matchMaterialLaborSummary(l) === null,
  );
  return cutAt === -1 ? lines : lines.slice(0, cutAt);
}

/**
 * Extracts every position line from the lines of an invoice. A standalone date line
 * (see {@link BARE_DATE_RE} — a Sammelrechnung's Leistungsdatum printed once
 * before the block of positions it covers) is itself never a position, but
 * is applied forward as `treatmentDate` to every following position that
 * doesn't carry its own inline date, until a later date line supersedes it.
 *
 * Each position carries the index into `lines` it came from
 * ({@link RawPosition.sourceLineIndex}). For a position joined from several lines
 * that is the first of them which reads as a position by itself, else the first.
 *
 * `isKnownZiffer`, when given, is threaded into {@link parsePositionLine} to
 * drive its Tabellen-Lookahead for bare FDI tooth numbers (issue #250).
 *
 * Two dental/orthodontic special cases (issue #251) are handled on the **raw**
 * lines, before the continuation-joining runs: the §9-GOZ practice-lab summary
 * line becomes one `Material-/Laborkosten` Sammelposition
 * ({@link matchMaterialLaborSummary}), and an attached Eigenlabor-/Materialbeleg
 * ({@link isBelegSectionMarker}) truncates extraction — cutting it before the
 * join step keeps the marker from being absorbed as a description continuation.
 */
export function extractPositions(lines: string[], isKnownZiffer?: ZifferKnownCheck): RawPosition[] {
  const positions: RawPosition[] = [];

  const sourceLineIndex = (sources: number[]): number =>
    (sources.length > 1
      ? sources.find(
          (i) => matchMaterialLaborSummary(lines[i]!) ?? parsePositionLine(lines[i]!) !== null,
        )
      : undefined) ?? sources[0]!;

  const joined = joinDescriptionContinuations(
    joinContinuationLines(numberLines(linesBeforeBeleg(lines))),
  );
  let currentDate: string | null = null;
  for (const { text: line, sources } of joined) {
    const trimmed = line.trim();

    // §9-GOZ practice-lab expenses → one Material-/Laborkosten Sammelposition
    // (Anzahl 1 × Basis = Betrag), checked before the bare-date/position parsing.
    const summary = matchMaterialLaborSummary(trimmed);
    if (summary) {
      // OCR sometimes delivers the summary line twice (repeated Zwischensummen
      // block, Seitenübertrag); a second position with the same amount would
      // double the Material-/Laborkosten, so only the first occurrence is
      // kept. A second summary with a *different* amount is a distinct expense
      // block (e.g. Eigen- + Fremdlabor) and stays.
      const isDuplicate = positions.some(
        (p) =>
          p.nonScheduleCategory === 'Material-/Laborkosten' && p.chargedAmount === summary.amount,
      );
      if (!isDuplicate) {
        positions.push({
          ziffer: '',
          quantity: 1,
          multiplier: 1,
          chargedAmount: summary.amount,
          raw: trimmed,
          ocrDescription: summary.description,
          treatmentDate: currentDate,
          detectedSchedule: null,
          nonScheduleCategory: 'Material-/Laborkosten',
          sourceLineIndex: sourceLineIndex(sources),
        });
      }
      continue;
    }

    const bareDate = BARE_DATE_RE.exec(trimmed);
    if (bareDate) {
      // An unreadable one still opens a new block, whose date is then unknown.
      currentDate = dateFromMatch(bareDate);
      continue;
    }
    const p = parsePositionLine(line, isKnownZiffer);
    if (p) {
      positions.push({
        ...p,
        treatmentDate: p.treatmentDate ?? currentDate,
        sourceLineIndex: sourceLineIndex(sources),
      });
    }
  }
  return positions;
}

// ---------------------------------------------------------------------------
// Lookup + per-position validation
// ---------------------------------------------------------------------------

/**
 * Builds a normalised Ziffer → entry index for a table. Build it once per table
 * and thread it into {@link lookupPosition} / {@link validateInvoice}; rebuilding
 * it per position turns the O(positions) lookup pass into O(positions × table-size).
 */
export function buildIndex(table: FeeScheduleTable): Map<string, FeeEntry> {
  const index = new Map<string, FeeEntry>();
  for (const entry of Object.values(table.entries)) {
    index.set(normalizeZiffer(entry.ziffer), entry);
  }
  return index;
}

/**
 * Looks a {@link RawPosition} up in the table and runs the §5 per-position
 * checks. The flagging threshold comes from the entry's `maxMultiplier` (or, as
 * a fallback, the category's `regelhoechstsatz`) — never hard-coded. Entries
 * with a `fixedFactor` constraint are checked against that fixed factor instead.
 * The charged amount is checked against Basis × Faktor × Anzahl.
 *
 * `index` is required (build it once with {@link buildIndex} and reuse it across
 * every position) so the per-position lookup pass stays O(positions) rather than
 * rebuilding the whole-table index on each call.
 */
export function lookupPosition(
  raw: RawPosition,
  table: FeeScheduleTable,
  index: Map<string, FeeEntry>,
): ParsedPosition {
  const normalizedZiffer = normalizeZiffer(raw.ziffer);
  const flags: PositionFlag[] = [];
  const base = {
    ziffer: raw.ziffer,
    normalizedZiffer,
    description: raw.ocrDescription ?? undefined,
    quantity: raw.quantity,
    multiplier: raw.multiplier,
    chargedAmount: raw.chargedAmount,
    flags,
    raw: raw.raw,
    treatmentDate: raw.treatmentDate ?? null,
    feeSchedule: table.feeSchedule,
    sourceLineIndex: raw.sourceLineIndex,
  };
  /** Table-derived fields of a position without a table entry. */
  const noEntry = {
    baseAmount: null,
    category: null,
    benefitCategory: null,
    maxMultiplier: null,
    known: false,
  };
  const flagged = (code: PositionFlagCode, reason: string): ParsedPosition => {
    flags.push({ code, reason });
    return { ...base, ...noEntry, isValid: false };
  };

  if (raw.nonScheduleCategory) {
    // A non-fee-schedule Sammelposition (currently only the §9-GOZ practice-lab
    // expense summary → 'Material-/Laborkosten'): no Ziffer, so no table lookup
    // and no §5 factor check. The amount is Anzahl × Basis; the tariff
    // benefit_category is derived later (frontend) from the invoice's honorar
    // positions, not from a table lookup, so it is valid without a lookup.
    return {
      ...base,
      ...noEntry,
      ziffer: '',
      normalizedZiffer: '',
      baseAmount: roundCents(raw.chargedAmount / (raw.quantity || 1)),
      isValid: true,
      nonScheduleCategory: raw.nonScheduleCategory,
    };
  }

  if (raw.ziffer === '') {
    // parsePositionLine's Ziffer-less fallback: the line resolved a real
    // Faktor + Betrag pair but OCR never carried a leading GOÄ number, so
    // there's nothing to look up — flag for manual completion instead of
    // guessing.
    return flagged(
      'ziffer_not_detected',
      'Keine GOÄ-Ziffer erkannt (OCR) – bitte Position manuell prüfen und Ziffer ergänzen.',
    );
  }

  const entry = index.get(normalizedZiffer);

  if (!entry) {
    return flagged(
      'unknown_ziffer',
      `Ziffer ${raw.ziffer} ist in der ${table.feeSchedule}-Tabelle nicht bekannt.`,
    );
  }

  const fixed = entry.constraints?.find(
    (c): c is Extract<Constraint, { type: 'fixedFactor' }> => c.type === 'fixedFactor',
  );
  if (fixed) {
    if (Math.abs(raw.multiplier - fixed.factor) > EPS) {
      flags.push({
        code: 'fixed_factor_mismatch',
        reason:
          `Position ${entry.ziffer} ist nur mit festem Gebührensatz (${formatFactor(fixed.factor)}) ` +
          `berechnungsfähig, abgerechnet wurde Faktor ${formatFactor(raw.multiplier)}.`,
      });
    }
  } else {
    const limit =
      entry.maxMultiplier ?? table.multiplierLimits[entry.category]?.regelhoechstsatz ?? null;
    if (limit != null && raw.multiplier > limit + EPS) {
      flags.push({
        code: 'multiplier_exceeds_limit',
        reason: `Steigerungsfaktor ${formatFactor(raw.multiplier)} überschreitet den Regelhöchstsatz ${formatFactor(limit)} (${lawRef(table.feeSchedule)}).`,
      });
    }
  }

  const figures = {
    baseAmount: entry.baseAmount,
    multiplier: raw.multiplier,
    quantity: raw.quantity,
    chargedAmount: raw.chargedAmount,
  };
  if (!amountMatchesFee(figures)) {
    flags.push({ code: 'amount_mismatch', reason: amountMismatchReason(figures) });
  }

  return {
    ...base,
    // Prefer the text extracted directly from the OCR line; fall back to the
    // fee schedule's Leistungslegende when no description appeared on the line.
    description: raw.ocrDescription || entry.description,
    baseAmount: entry.baseAmount,
    category: entry.category,
    benefitCategory: entry.benefitCategory,
    maxMultiplier: entry.maxMultiplier,
    known: true,
    isValid: flags.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Whole-invoice constraint validation
// ---------------------------------------------------------------------------

/**
 * Validates a set of positions against the cross-number dependency model:
 * `excludes`/`mutualExclusion` (symmetric incompatibility), `requires`,
 * `componentOf`, `maxFrequency`, `maxAmount`, `minDuration` and `ageLimit`.
 *
 * Frequency and amount limits are evaluated treating the supplied positions as
 * a single scope window (one session/day/case); cross-invoice windowing is out
 * of scope here.
 *
 * `index` defaults to a freshly built one, but callers that already built it
 * (e.g. {@link parseInvoice}) should thread it in to avoid rebuilding the
 * whole-table index a second time per invoice.
 */
export function validateInvoice(
  positions: ParsedPosition[],
  table: FeeScheduleTable,
  context: ValidationContext = {},
  index: Map<string, FeeEntry> = buildIndex(table),
): ConstraintViolation[] {
  const violations: ConstraintViolation[] = [];

  const indicesByZiffer = new Map<string, number[]>();
  positions.forEach((p, i) => {
    const arr = indicesByZiffer.get(p.normalizedZiffer) ?? [];
    arr.push(i);
    indicesByZiffer.set(p.normalizedZiffer, arr);
  });
  const present = new Set(indicesByZiffer.keys());

  // --- Incompatibility: excludes + mutualExclusion → symmetric pair set ---
  // NUL as separator: no Ziffer can ever contain it (unlike a space, which a
  // future table entry could plausibly carry), so `key.split(PAIR_SEP)` is
  // guaranteed to recover exactly the two Ziffern. Written as an escape
  // sequence — a raw NUL byte would make grep/diff treat this file as binary.
  const PAIR_SEP = '\0';
  const conflictRule = new Map<string, { sourceText: string; ruleId?: string }>();
  const addPair = (a: string, b: string, rule: { sourceText: string; ruleId?: string }): void => {
    if (a === b) return;
    const key = [a, b].sort().join(PAIR_SEP);
    if (!conflictRule.has(key)) conflictRule.set(key, rule);
  };

  for (const ziffer of present) {
    const entry = index.get(ziffer);
    if (!entry?.constraints) continue;
    for (const c of entry.constraints) {
      if (c.type !== 'excludes') continue;
      for (const other of c.ziffern) {
        const no = normalizeZiffer(other);
        if (present.has(no)) addPair(ziffer, no, { sourceText: c.sourceText });
      }
    }
  }
  for (const group of table.constraintGroups) {
    if (group.type !== 'mutualExclusion') continue;
    const members = group.members.map(normalizeZiffer).filter((m) => present.has(m));
    for (let i = 0; i < members.length; i++) {
      const mi = members[i];
      if (mi === undefined) continue;
      for (let j = i + 1; j < members.length; j++) {
        const mj = members[j];
        if (mj === undefined) continue;
        addPair(mi, mj, { sourceText: group.sourceText, ruleId: group.id });
      }
    }
  }
  // "Nicht nebeneinander berechnungsfähig" bezieht sich auf dieselbe
  // Behandlungssitzung/denselben Behandlungstag: ein Paar wird nur geflaggt,
  // wenn beide Ziffern am selben treatmentDate auftreten. Positionen ohne Datum
  // gelten konservativ als potenziell tagesgleich (kein "Nebeneinander"
  // ausschließbar), sodass ohne Datumsangabe weiterhin geflaggt wird.
  const dateInfo = (ziffer: string): { byDate: Map<string, number[]>; hasUnknown: boolean } => {
    const byDate = new Map<string, number[]>();
    let hasUnknown = false;
    for (const i of indicesByZiffer.get(ziffer) ?? []) {
      const d = positions[i]?.treatmentDate ?? null;
      if (d === null) {
        hasUnknown = true;
      } else {
        const g = byDate.get(d) ?? [];
        g.push(i);
        byDate.set(d, g);
      }
    }
    return { byDate, hasUnknown };
  };

  for (const [key, rule] of conflictRule) {
    const [a, b] = key.split(PAIR_SEP);
    if (a === undefined || b === undefined) continue;
    const ia = dateInfo(a);
    const ib = dateInfo(b);
    const sharedDates = [...ia.byDate.keys()].filter((d) => ib.byDate.has(d));
    const conservative = ia.hasUnknown || ib.hasUnknown;
    if (sharedDates.length === 0 && !conservative) continue;
    const positionIndices = (
      conservative
        ? [...(indicesByZiffer.get(a) ?? []), ...(indicesByZiffer.get(b) ?? [])]
        : sharedDates.flatMap((d) => [...(ia.byDate.get(d) ?? []), ...(ib.byDate.get(d) ?? [])])
    ).sort((x, y) => x - y);
    violations.push({
      type: 'excludes',
      message: `Die Ziffern ${a} und ${b} sind nicht nebeneinander berechnungsfähig.`,
      sourceText: rule.sourceText,
      ...(rule.ruleId ? { ruleId: rule.ruleId } : {}),
      ziffern: [a, b],
      positionIndices,
    });
  }

  // --- Per-entry constraints needing the whole invoice / context ---
  for (const [ziffer, idxs] of indicesByZiffer) {
    const entry = index.get(ziffer);
    if (!entry?.constraints) continue;
    for (const c of entry.constraints) {
      const report = (
        type: ConstraintViolationType,
        message: string,
        positionIndices: number[],
        extraZiffern: string[] = [],
      ): void => {
        violations.push({
          type,
          message,
          sourceText: c.sourceText,
          ziffern: [ziffer, ...extraZiffern],
          positionIndices: [...positionIndices],
        });
      };

      switch (c.type) {
        case 'requires': {
          if (!c.anyOf.some((x) => present.has(normalizeZiffer(x)))) {
            report(
              'requires',
              `Die Ziffer ${ziffer} ist ein Zuschlag und nur zusammen mit einer der Basisleistungen ${c.anyOf.join(', ')} berechnungsfähig.`,
              idxs,
              c.anyOf,
            );
          }
          break;
        }
        case 'componentOf': {
          const hit = c.ziffern.map(normalizeZiffer).filter((x) => present.has(x));
          if (hit.length > 0) {
            report(
              'componentOf',
              `Die Ziffer ${ziffer} ist Bestandteil der Leistung nach ${hit.join(', ')} und nicht separat berechnungsfähig.`,
              [...idxs, ...hit.flatMap((h) => indicesByZiffer.get(h) ?? [])].sort((x, y) => x - y),
              hit,
            );
          }
          break;
        }
        case 'maxFrequency': {
          // Per session/day the positions are grouped by treatmentDate, so a
          // code that legitimately appears once per session on a
          // Sammelrechnung is not flagged for the sum across all sessions.
          const byDate = c.scope === 'session' || c.scope === 'day';
          const groups = new Map<string, number[]>();
          for (const i of idxs) {
            const key = byDate ? (positions[i]?.treatmentDate ?? '(unbekannt)') : '*';
            const group = groups.get(key) ?? [];
            group.push(i);
            groups.set(key, group);
          }
          for (const groupIdxs of groups.values()) {
            const count = groupIdxs.reduce((sum, i) => sum + (positions[i]?.quantity || 1), 0);
            if (count > c.count) {
              report(
                'maxFrequency',
                `Die Ziffer ${ziffer} ist höchstens ${c.count}× ${scopeLabel(c.scope)} berechnungsfähig, abgerechnet ${count}×.`,
                groupIdxs,
              );
            }
          }
          break;
        }
        case 'minDuration': {
          for (const i of idxs) {
            const d = positions[i]?.durationMinutes;
            if (d != null && d < c.minutes) {
              report(
                'minDuration',
                `Die Ziffer ${ziffer} setzt eine Mindestdauer von ${c.minutes} Minuten voraus (angegeben: ${d}).`,
                [i],
              );
            }
          }
          break;
        }
        case 'ageLimit': {
          const age = context.patientAgeYears;
          if (age == null) break;
          if (c.maxAgeYears != null && age > c.maxAgeYears) {
            report(
              'ageLimit',
              `Die Ziffer ${ziffer} ist nur bis zum vollendeten ${c.maxAgeYears}. Lebensjahr berechnungsfähig (Patientenalter: ${age}).`,
              idxs,
            );
          }
          if (c.minAgeYears != null && age < c.minAgeYears) {
            report(
              'ageLimit',
              `Die Ziffer ${ziffer} ist erst ab einem Alter von ${c.minAgeYears} Jahren berechnungsfähig (Patientenalter: ${age}).`,
              idxs,
            );
          }
          break;
        }
        // excludes is handled above as a symmetric pair; fixedFactor is a
        // per-position check in lookupPosition.
        default:
          break;
      }
    }
  }

  // --- maxAmount groups (Höchstwert, 1.0× basis) ---
  for (const group of table.constraintGroups) {
    if (group.type !== 'maxAmount') continue;
    const members = group.members.map(normalizeZiffer).filter((m) => present.has(m));
    if (members.length === 0) continue;
    let sum = 0;
    const positionIndices: number[] = [];
    for (const m of members) {
      for (const i of indicesByZiffer.get(m) ?? []) {
        const p = positions[i];
        if (!p) continue;
        sum += (p.baseAmount ?? 0) * (p.quantity || 1);
        positionIndices.push(i);
      }
    }
    if (sum > group.amount + EPS) {
      violations.push({
        type: 'maxAmount',
        message: `Der Höchstwert von ${formatEur(group.amount)} (1,0-fach) für die Nummern ${group.members.join(', ')} ist überschritten (Summe: ${formatEur(sum)}).`,
        sourceText: group.sourceText,
        ruleId: group.id,
        ziffern: members,
        positionIndices: positionIndices.sort((x, y) => x - y),
      });
    }
  }

  return violations;
}

/**
 * Rolls whole-invoice violations into each affected position's own
 * `isValid`/`flags` — the single per-position channel that gets persisted
 * (`is_valid`/`flag_reason`) and rendered, so a cross-position problem (e.g.
 * an `excludes` pair) doesn't need a separate storage or display path.
 */
function applyConstraintViolations(
  positions: ParsedPosition[],
  violations: ConstraintViolation[],
): ParsedPosition[] {
  if (violations.length === 0) return positions;
  const flagsByIndex: PositionFlag[][] = [];
  for (const v of violations) {
    for (const i of v.positionIndices) {
      (flagsByIndex[i] ??= []).push({ code: 'constraint_violation', reason: v.message });
    }
  }
  return positions.map((p, i) => {
    const extra = flagsByIndex[i];
    if (!extra) return p;
    return { ...p, isValid: false, flags: [...p.flags, ...extra] };
  });
}

/** A fee table together with its {@link buildIndex} lookup. */
export interface IndexedFeeTable {
  table: FeeScheduleTable;
  index: Map<string, FeeEntry>;
}

/**
 * Runs whole-invoice constraint validation across (possibly mixed-schedule)
 * positions, grouping by {@link ParsedPosition.feeSchedule} since e.g. GOÄ
 * rules never apply to GOZ positions, and merges the result back into the
 * returned positions via {@link applyConstraintViolations}.
 */
export function validatePositions(
  positions: ParsedPosition[],
  schedules: Map<FeeScheduleId, IndexedFeeTable>,
  context: ValidationContext = {},
): { positions: ParsedPosition[]; violations: ConstraintViolation[] } {
  const violations: ConstraintViolation[] = [];
  for (const [scheduleId, { table, index }] of schedules) {
    const schedIdxs: number[] = [];
    const schedPos: ParsedPosition[] = [];
    positions.forEach((p, i) => {
      if (p.feeSchedule === scheduleId) {
        schedIdxs.push(i);
        schedPos.push(p);
      }
    }); // Array#forEach skips holes, so rows without a ParsedPosition are excluded.
    if (schedPos.length === 0) continue;
    for (const v of validateInvoice(schedPos, table, context, index)) {
      violations.push({ ...v, positionIndices: v.positionIndices.map((i) => schedIdxs[i] ?? i) });
    }
  }
  return { positions: applyConstraintViolations(positions, violations), violations };
}

// ---------------------------------------------------------------------------
// Top-level entry point
// ---------------------------------------------------------------------------

/**
 * Parses (OCR'd) invoice text against one or more fee schedules: extracts
 * fields and positions, looks each position up in the appropriate table
 * (detected from the line's prefix letter, falling back to the primary table),
 * runs §5 per-position checks and per-schedule whole-invoice dependency
 * validation.
 *
 * Pass an array to support mixed invoices (e.g. `[gozTable, goaeTable]` when
 * the orthodontist bills GOZ positions plus `Ä1`/`Ä5` GOÄ consultation codes).
 * The first element is the primary/default schedule.
 */
export function parseInvoice(
  text: string,
  tables: FeeScheduleTable | FeeScheduleTable[],
  context: ValidationContext = {},
): ParsedInvoice {
  const tableArray = Array.isArray(tables) ? tables : [tables];
  const primaryTable = tableArray[0]!;

  const tableBySchedule = new Map<FeeScheduleId, IndexedFeeTable>();
  for (const t of tableArray) {
    tableBySchedule.set(t.feeSchedule, { table: t, index: buildIndex(t) });
  }
  const primaryEntry = tableBySchedule.get(primaryTable.feeSchedule)!;

  // Drives the Tabellen-Lookahead in parsePositionLine (issue #250): resolves
  // against the schedule detected on the candidate token, falling back to the
  // primary/default table, mirroring how positions themselves pick a table
  // below.
  const isKnownZiffer: ZifferKnownCheck = (ziffer, schedule) => {
    const entry = tableBySchedule.get(schedule ?? primaryTable.feeSchedule) ?? primaryEntry;
    return entry.index.has(normalizeZiffer(ziffer));
  };

  const fields = extractInvoiceFields(text);
  const rawPositions = extractPositions(text.split(/\r?\n/), isKnownZiffer);

  const rawPositionsLookedUp = rawPositions.map((raw) => {
    const scheduleId = raw.detectedSchedule ?? primaryTable.feeSchedule;
    const { table, index } = tableBySchedule.get(scheduleId) ?? primaryEntry;
    return lookupPosition(raw, table, index);
  });

  // Run constraint validation per schedule (GOÄ rules don't span GOZ positions)
  // and merge violations into each affected position's isValid/flags.
  const { positions, violations } = validatePositions(
    rawPositionsLookedUp,
    tableBySchedule,
    context,
  );

  const totalAmount = roundCents(positions.reduce((sum, p) => sum + p.chargedAmount, 0));

  return {
    feeSchedule: primaryTable.feeSchedule,
    invoiceDate: fields.invoiceDate,
    paymentDueDate: extractPaymentDueDate(text, fields.invoiceDate),
    invoiceNumber: fields.invoiceNumber,
    providerName: fields.providerName,
    positions,
    violations,
    totalAmount,
    printedTotal: extractPrintedTotal(text),
  };
}

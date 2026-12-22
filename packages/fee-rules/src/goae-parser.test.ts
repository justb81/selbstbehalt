// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import type {
  Constraint,
  ConstraintGroup,
  FeeCategory,
  FeeEntry,
  FeeScheduleId,
  FeeScheduleTable,
  MultiplierLimit,
} from './data/fee-schedule.js';
import realGoae from './data/goae.json' with { type: 'json' };
import realGot from './data/got.json' with { type: 'json' };
import realGoz from './data/goz.json' with { type: 'json' };
import {
  buildIndex,
  detectProviderType,
  extractInvoiceFields,
  extractPaymentDueDate,
  extractPositions,
  extractPrintedTotal,
  isAuslagenersatzDescription,
  isBelegSectionMarker,
  lookupPosition,
  matchMaterialLaborSummary,
  normalizeZiffer,
  parseGermanNumber,
  parseInvoice,
  parsePositionLine,
  validateInvoice,
  validatePositions,
  type ParsedPosition,
  type RawPosition,
} from './goae-parser.js';

const goaeTable = realGoae as unknown as FeeScheduleTable;
const gotTable = realGot as unknown as FeeScheduleTable;
const gozTable = realGoz as unknown as FeeScheduleTable;

// ---------------------------------------------------------------------------
// Synthetic-table builders — let each constraint type be exercised in isolation
// with deterministic data, independent of table regeneration.
// ---------------------------------------------------------------------------

const STD_LIMITS: Record<FeeCategory, MultiplierLimit> = {
  default: { regelhoechstsatz: 2.3, hoechstsatz: 3.5 },
  technical: { regelhoechstsatz: 1.8, hoechstsatz: 2.5 },
  lab: { regelhoechstsatz: 1.15, hoechstsatz: 1.3 },
  inpatient: { regelhoechstsatz: 1.8, hoechstsatz: 2.5 },
};

function entry(ziffer: string, overrides: Partial<FeeEntry> = {}): FeeEntry {
  return {
    ziffer,
    description: `Leistung ${ziffer}`,
    points: 100,
    baseAmount: 5.83,
    category: 'default',
    benefitCategory: 'ambulant',
    maxMultiplier: 2.3,
    ...overrides,
  };
}

function makeTable(
  entries: FeeEntry[],
  constraintGroups: ConstraintGroup[] = [],
  feeSchedule: FeeScheduleId = 'GOÄ',
): FeeScheduleTable {
  return {
    schema: 'fee-schedule/v1',
    feeSchedule,
    version: 'test',
    source: {
      law: 'test',
      file: 'test',
      doknr: 'test',
      lawStatus: 'test',
      buildDate: 'test',
    },
    pointValueCents: feeSchedule === 'GOT' ? null : 5.82873,
    currency: 'EUR',
    multiplierLimits: STD_LIMITS,
    entries: Object.fromEntries(entries.map((e) => [e.ziffer, e])),
    constraintGroups,
  };
}

/**
 * Looks a single position up, building the index on the fly — a convenience for
 * the unit tests, which exercise tiny synthetic tables one position at a time.
 * Production callers must build the index once and thread it (see {@link buildIndex}).
 */
function look(raw: RawPosition, table: FeeScheduleTable): ParsedPosition {
  return lookupPosition(raw, table, buildIndex(table));
}

/**
 * Builds the `isKnownZiffer` callback {@link parsePositionLine}'s
 * Tabellen-Lookahead expects, backed by a single table's index — a
 * convenience for tests that don't need the multi-schedule resolution
 * {@link parseInvoice} does.
 */
function knownZifferIn(table: FeeScheduleTable) {
  const index = buildIndex(table);
  return (ziffer: string) => index.has(normalizeZiffer(ziffer));
}

/** Build a ParsedPosition straight from raw values (skips text extraction). */
function pos(
  ziffer: string,
  table: FeeScheduleTable,
  overrides: {
    multiplier?: number;
    quantity?: number;
    durationMinutes?: number;
    treatmentDate?: string | null;
  } = {},
): ParsedPosition {
  const p = look(
    {
      ziffer,
      quantity: overrides.quantity ?? 1,
      multiplier: overrides.multiplier ?? 1,
      chargedAmount: 0,
      raw: ziffer,
    },
    table,
  );
  if (overrides.durationMinutes != null) p.durationMinutes = overrides.durationMinutes;
  if (overrides.treatmentDate !== undefined) p.treatmentDate = overrides.treatmentDate;
  return p;
}

// ---------------------------------------------------------------------------
// Number / Ziffer helpers
// ---------------------------------------------------------------------------

describe('parseGermanNumber', () => {
  it('parses decimal comma', () => {
    expect(parseGermanNumber('10,72')).toBe(10.72);
    expect(parseGermanNumber('2,3')).toBe(2.3);
    expect(parseGermanNumber('1,15')).toBe(1.15);
  });

  it('parses thousands dot with decimal comma', () => {
    expect(parseGermanNumber('1.234,56')).toBe(1234.56);
    expect(parseGermanNumber('1.234.567,89')).toBe(1234567.89);
  });

  it('treats a lone grouping dot as thousands, a lone 2-digit dot as decimal', () => {
    expect(parseGermanNumber('1.234')).toBe(1234);
    expect(parseGermanNumber('10.72')).toBe(10.72);
  });

  it('strips currency symbols and whitespace', () => {
    expect(parseGermanNumber(' 10,72 € ')).toBe(10.72);
  });

  it('returns NaN for empty input', () => {
    expect(Number.isNaN(parseGermanNumber('  '))).toBe(true);
  });
});

describe('normalizeZiffer', () => {
  it('strips leading zeros', () => {
    expect(normalizeZiffer('0001')).toBe('1');
    expect(normalizeZiffer('0010')).toBe('10');
  });

  it('keeps and lower-cases letter suffixes', () => {
    expect(normalizeZiffer('1829A')).toBe('1829a');
    expect(normalizeZiffer('1829a')).toBe('1829a');
  });

  it('leaves a lone zero intact', () => {
    expect(normalizeZiffer('0')).toBe('0');
  });
});

// ---------------------------------------------------------------------------
// Field extraction
// ---------------------------------------------------------------------------

describe('extractInvoiceFields', () => {
  const text = [
    'Praxis Dr. med. Anna Beispiel',
    'Musterstraße 1, 12345 Berlin',
    'Rechnungsnummer: 2024-0815',
    'Rechnungsdatum: 27.06.2026',
    '',
    '1   Beratung   2,3   10,72',
  ].join('\n');

  it('extracts a labelled date as ISO', () => {
    expect(extractInvoiceFields(text).invoiceDate).toBe('2026-06-27');
  });

  it('extracts the invoice number', () => {
    expect(extractInvoiceFields(text).invoiceNumber).toBe('2024-0815');
  });

  it('extracts the provider line', () => {
    expect(extractInvoiceFields(text).providerName).toBe('Praxis Dr. med. Anna Beispiel');
  });

  it('expands a two-digit year', () => {
    expect(extractInvoiceFields('Datum 01.02.24').invoiceDate).toBe('2024-02-01');
  });

  it('falls back to the first non-empty line as provider, null date/number', () => {
    const fields = extractInvoiceFields('Irgendein Anbieter\nohne Datum');
    expect(fields.providerName).toBe('Irgendein Anbieter');
    expect(fields.invoiceDate).toBeNull();
    expect(fields.invoiceNumber).toBeNull();
  });

  it('returns null provider for empty text', () => {
    expect(extractInvoiceFields('').providerName).toBeNull();
  });

  it('skips boilerplate before the label and takes the real number (#252)', () => {
    const dzrText = [
      'Praxis Dr. med. Anna Beispiel',
      'Bei Zahlung und Schriftverkehr bitte unbedingt Rechnungs-Nr. angeben.',
      'Rechnungsnummer: 375135/07',
    ].join('\n');
    expect(extractInvoiceFields(dzrText).invoiceNumber).toBe('375135/07');
  });

  it('returns null when no candidate contains a digit', () => {
    const text = 'Bei Zahlung und Schriftverkehr bitte unbedingt Rechnungs-Nr. angeben.';
    expect(extractInvoiceFields(text).invoiceNumber).toBeNull();
  });

  it('strips a trailing sentence period from the captured number', () => {
    const text = 'Rechnungsnummer: 375135/07.';
    expect(extractInvoiceFields(text).invoiceNumber).toBe('375135/07');
  });

  it('does not mistake a Zahlungsziel date for the Rechnungsdatum (#288)', () => {
    // No labelled Rechnungsdatum, and the due date is printed first.
    const text = [
      'Praxis Dr. med. Anna Beispiel',
      'Zahlbar bis 15.08.2026',
      'Erstellt 27.06.2026',
    ].join('\n');
    expect(extractInvoiceFields(text).invoiceDate).toBe('2026-06-27');
  });

  it('still finds a date when every line mentions a Zahlungsziel', () => {
    expect(extractInvoiceFields('zahlbar bis 15.08.2026').invoiceDate).toBe('2026-08-15');
  });

  it.each(['18.11.202', '31.02.2026', '18.13.2026', '00.11.2026', '18.11.2826'])(
    'treats the misread date %s as unknown',
    (date) => {
      expect(extractInvoiceFields(`Rechnungsdatum: ${date}`).invoiceDate).toBeNull();
    },
  );

  it('takes the next readable date when the labelled one is misread', () => {
    const text = 'Rechnungsdatum: 18.11.202 6\nMusterstadt, 18.11.2026';
    expect(extractInvoiceFields(text).invoiceDate).toBe('2026-11-18');
  });

  it('does not take a footnote star at the end of a line for a birth date', () => {
    expect(extractInvoiceFields('Leistungen *\n18.11.2026').invoiceDate).toBe('2026-11-18');
  });

  it.each(['*24.08.2013', 'geb. 24.08.2013', 'geboren am 24.08.2013', 'Geburtsdatum: 24.08.2013'])(
    'never reads the birth date "%s" as the Rechnungsdatum',
    (birth) => {
      expect(extractInvoiceFields(`Mia Mustermann ${birth}`).invoiceDate).toBeNull();
      expect(extractInvoiceFields(`Mia Mustermann ${birth} Datum: 18.11.2026`).invoiceDate).toBe(
        '2026-11-18',
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Zahlungsziel (issue #288)
// ---------------------------------------------------------------------------

describe('extractPaymentDueDate (issue #288)', () => {
  const header = ['Praxis Dr. med. Anna Beispiel', 'Rechnungsdatum: 01.06.2026'];
  const positions = ['07.06.2026 1   Beratung   2,3   10,72', '0340  Erörterung  2,3  46,25'];
  const build = (...footer: string[]) => [...header, ...positions, ...footer].join('\n');

  describe('explicitly labelled dates', () => {
    const cases: [string, string][] = [
      ['Zahlbar bis 15.08.2026', '2026-08-15'],
      ['zahlbar bis zum 15.08.2026', '2026-08-15'],
      ['Zahlungsziel: 15.08.2026', '2026-08-15'],
      ['Zahlungstermin 15.08.2026', '2026-08-15'],
      ['Fälligkeit: 15.08.2026', '2026-08-15'],
      ['Fälligkeitsdatum 15.08.2026', '2026-08-15'],
      ['fällig am 15.08.2026', '2026-08-15'],
      ['Zahlung bis zum 15.08.2026', '2026-08-15'],
      ['Bitte zu zahlen bis 15.08.2026', '2026-08-15'],
      ['Bitte überweisen Sie den Betrag bis zum 15.08.2026', '2026-08-15'],
      ['Zahlbar bis 15.08.26', '2026-08-15'],
    ];
    it.each(cases)('reads "%s" as %s', (line, expected) => {
      expect(extractPaymentDueDate(build(line), '2026-06-01')).toBe(expected);
    });

    it('reads a label whose date OCR pushed onto the next line', () => {
      expect(extractPaymentDueDate(build('Zahlungsziel:', '15.08.2026'), '2026-06-01')).toBe(
        '2026-08-15',
      );
    });

    it('wins over a term stated in the same footer', () => {
      const text = build('Zahlbar bis 15.08.2026', 'zahlbar innerhalb 14 Tagen');
      expect(extractPaymentDueDate(text, '2026-06-01')).toBe('2026-08-15');
    });

    it('needs no invoice date', () => {
      expect(extractPaymentDueDate(build('Zahlbar bis 15.08.2026'), null)).toBe('2026-08-15');
    });
  });

  describe('terms stated in days', () => {
    const cases: [string, string][] = [
      ['Fällig zahlbar 14 Tage ab Rechnungsdatum', '2026-06-15'],
      ['zahlbar innerhalb 14 Tagen', '2026-06-15'],
      ['zahlbar innerhalb von 30 Tagen ohne Abzug', '2026-07-01'],
      ['Zahlbar binnen 10 Tagen', '2026-06-11'],
      ['Zahlungsziel: 14 Tage', '2026-06-15'],
      ['Zahlungsfrist 21 Tage', '2026-06-22'],
      ['Zahlungsbedingungen: 30 Tage netto', '2026-07-01'],
      ['Bitte überweisen Sie den Betrag innerhalb von 14 Kalendertagen', '2026-06-15'],
    ];
    it.each(cases)('reads "%s" as %s', (line, expected) => {
      expect(extractPaymentDueDate(build(line), '2026-06-01')).toBe(expected);
    });

    it('ignores an implausible term', () => {
      expect(extractPaymentDueDate(build('zahlbar innerhalb 400 Tagen'), '2026-06-01')).toBeNull();
      expect(extractPaymentDueDate(build('zahlbar innerhalb 0 Tagen'), '2026-06-01')).toBeNull();
    });

    it('returns null for a term without an invoice date to count from', () => {
      expect(extractPaymentDueDate(build('zahlbar innerhalb 14 Tagen'), null)).toBeNull();
    });
  });

  describe('unlabelled future dates', () => {
    it('takes the earliest plausible date after the invoice date', () => {
      const text = build('Überweisung erbeten', '15.08.2026', '20.09.2026');
      expect(extractPaymentDueDate(text, '2026-06-01')).toBe('2026-08-15');
    });

    it('ignores dates at or before the invoice date', () => {
      expect(extractPaymentDueDate(build('Ausgestellt 01.06.2026'), '2026-06-01')).toBeNull();
      expect(extractPaymentDueDate(build('Vorbefund 12.03.2026'), '2026-06-01')).toBeNull();
    });

    it('ignores a date beyond the plausibility window', () => {
      expect(extractPaymentDueDate(build('Gültig bis 01.06.2027'), '2026-06-01')).toBeNull();
    });
  });

  describe('exclusion of the position block', () => {
    it('ignores treatment dates prefixed to position lines', () => {
      // The position's Leistungsdatum lies after the invoice date, which would
      // otherwise be picked up by the unlabelled fallback.
      const text = [...header, '07.07.2026 1   Beratung   2,3   10,72'].join('\n');
      expect(extractPaymentDueDate(text, '2026-06-01')).toBeNull();
    });

    it('ignores a standalone Leistungsdatum line (Sammelrechnung)', () => {
      const text = [...header, '07.07.2026', '1   Beratung   2,3   10,72'].join('\n');
      expect(extractPaymentDueDate(text, '2026-06-01')).toBeNull();
    });

    it('ignores a date inside a position line', () => {
      const text = [...header, '1  Beratung 07.07.2026  2,3  10,72'].join('\n');
      expect(extractPaymentDueDate(text, '2026-06-01')).toBeNull();
    });
  });

  describe('no Zahlungsziel stated', () => {
    it('returns null so the caller can apply the default term', () => {
      expect(extractPaymentDueDate(build(), '2026-06-01')).toBeNull();
    });

    it('treats "sofort fällig" as no stated Zahlungsziel', () => {
      expect(
        extractPaymentDueDate(build('Der Betrag ist sofort fällig.'), '2026-06-01'),
      ).toBeNull();
      expect(extractPaymentDueDate(build('zahlbar sofort ohne Abzug'), '2026-06-01')).toBeNull();
    });

    it('returns null for empty text', () => {
      expect(extractPaymentDueDate('', '2026-06-01')).toBeNull();
    });
  });
});

describe('detectProviderType (issues #183/#224)', () => {
  it('detects a dentist from "Zahnarztpraxis"/"Zahnärztin"', () => {
    expect(detectProviderType('Zahnarztpraxis Dr. Beispiel\n30  Eingehende Untersuchung')).toBe(
      'zahnarzt',
    );
    expect(detectProviderType('Anna Muster, Zahnärztin')).toBe('zahnarzt');
  });

  it('detects an orthodontist ahead of the more generic dentist match', () => {
    expect(detectProviderType('Kieferorthopädische Praxis Dr. Muster')).toBe('kieferorthopaede');
    expect(detectProviderType('Praxis für KFO')).toBe('kieferorthopaede');
    expect(detectProviderType('Praxis für Kieferorthopädie')).toBe('kieferorthopaede');
    expect(detectProviderType('Fachzahnarzt für Kieferorthopädie')).toBe('kieferorthopaede');
  });

  it('detects a dentist from compound words a leading word boundary would miss', () => {
    expect(detectProviderType('Fachzahnarzt Dr. Beispiel\n1  Beratung  2,3  10,72')).toBe(
      'zahnarzt',
    );
    expect(detectProviderType('Zahnärzte Mustermann & Partner')).toBe('zahnarzt');
  });

  it('detects a hospital from "Krankenhaus"/"Klinikum"', () => {
    expect(detectProviderType('Klinikum Musterstadt, Chirurgische Abteilung')).toBe('krankenhaus');
  });

  it('prefers the dental reading of a "Klinik" named for dental wording', () => {
    expect(detectProviderType('Klinik für Zahn-, Mund- und Kieferheilkunde')).toBe('zahnarzt');
  });

  it('defaults to "arzt" when no keyword matches', () => {
    expect(detectProviderType('Praxis Dr. med. Anna Beispiel\n1  Beratung  2,3  10,72')).toBe(
      'arzt',
    );
    expect(detectProviderType('')).toBe('arzt');
  });

  it('never auto-detects "sonstiges" (manual-only catch-all)', () => {
    expect(detectProviderType('Irgendein Anbieter ohne erkennbare Fachrichtung')).not.toBe(
      'sonstiges',
    );
  });
});

// ---------------------------------------------------------------------------
// Position extraction
// ---------------------------------------------------------------------------

describe('parsePositionLine / extractPositions', () => {
  it('parses Ziffer, factor and amount', () => {
    expect(parsePositionLine('1   Beratung   2,3   10,72')).toEqual({
      ziffer: '1',
      quantity: 1,
      multiplier: 2.3,
      chargedAmount: 10.72,
      raw: '1   Beratung   2,3   10,72',
      ocrDescription: 'Beratung',
      treatmentDate: null,
      detectedSchedule: null,
    });
  });

  it('reads an explicit quantity marker', () => {
    const p = parsePositionLine('250  Infusion   2x   1,8   8,40');
    expect(p).toMatchObject({ ziffer: '250', quantity: 2, multiplier: 1.8, chargedAmount: 8.4 });
  });

  it('treats a leading integer in a three-number run as the quantity', () => {
    const p = parsePositionLine('250  Infusion   3   1,8   8,40');
    expect(p).toMatchObject({ quantity: 3, multiplier: 1.8, chargedAmount: 8.4 });
  });

  it('handles thousands separators in the amount', () => {
    const p = parsePositionLine('5000  Große OP   2,3   1.234,56');
    expect(p?.chargedAmount).toBe(1234.56);
  });

  it('keeps letter-suffixed Ziffern', () => {
    expect(parsePositionLine('1829a  Leistung  1,8  20,00')?.ziffer).toBe('1829a');
  });

  it('ignores lines without a trailing number run', () => {
    expect(parsePositionLine('Musterstraße 1, 12345 Berlin')).toBeNull();
    expect(parsePositionLine('Rechnungsdatum: 27.06.2026')).toBeNull();
  });

  it('ignores a lone number with no factor+amount pair', () => {
    expect(parsePositionLine('1 4,66')).toBeNull();
  });

  it('stops the trailing run at a malformed (NaN) number token', () => {
    const p = parsePositionLine('5  Foo  9,9,9  2,3  10,72');
    expect(p).toMatchObject({ ziffer: '5', multiplier: 2.3, chargedAmount: 10.72 });
  });

  it('keeps quantity 1 when the leading number of a three-number run is not an integer', () => {
    const p = parsePositionLine('250  Foo  1,5  1,8  8,40');
    expect(p).toMatchObject({ quantity: 1, multiplier: 1.8, chargedAmount: 8.4 });
  });

  it('extracts only the real position lines from a full invoice', () => {
    const text = [
      'Praxis Dr. Beispiel',
      '12345 Berlin',
      '1   Beratung   2,3   10,72',
      '5   Untersuchung   2,3   10,72',
      'Summe: 21,44',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['1', '5']);
  });

  // --- Real-world OCR format variations ---

  it('parses a Ä-prefixed GOÄ code (Factor Qty Amount column order)', () => {
    const p = parsePositionLine('Ä6 Vollständige Untersuchung 2,3000 1 13.41');
    expect(p).toMatchObject({ ziffer: '6', multiplier: 2.3, quantity: 1, chargedAmount: 13.41 });
  });

  it('strips an OK/UK region prefix before the Ziffer', () => {
    const p = parsePositionLine('OK 6050 Starke Einengung 3,5000 1 59,05');
    expect(p).toMatchObject({ ziffer: '6050', multiplier: 3.5, quantity: 1, chargedAmount: 59.05 });
  });

  it('strips a leading treatment date before the Ziffer', () => {
    const p = parsePositionLine('07.05.24 1 Beratung 2,3 10,72');
    expect(p).toMatchObject({ ziffer: '1', multiplier: 2.3, chargedAmount: 10.72 });
  });

  it('strips a date AND an OK/UK prefix before the Ziffer', () => {
    const p = parsePositionLine('25.01.24 OK 6050 Beschreibung 3,5000 1 59,05');
    expect(p).toMatchObject({ ziffer: '6050', multiplier: 3.5, quantity: 1, chargedAmount: 59.05 });
  });

  // --- FDI-Zahnangaben in der Region-Spalte (issue #250) ---

  it('strips a hyphenated FDI tooth range before the Ziffer', () => {
    const p = parsePositionLine(
      '16-26, 0065 Optisch-elektronische Abformung (je Kieferhälfte, Diagnose- 2,3000 4 41,40',
    );
    expect(p).toMatchObject({ ziffer: '0065', multiplier: 2.3, quantity: 4, chargedAmount: 41.4 });
  });

  it('strips two combined FDI tooth ranges before the Ziffer (single line)', () => {
    const p = parsePositionLine('16-26, 36-46 0065 Optisch-elektronische Abformung 2,3000 4 41,40');
    expect(p).toMatchObject({ ziffer: '0065', multiplier: 2.3, quantity: 4, chargedAmount: 41.4 });
  });

  it('strips a comma-separated FDI tooth list before the Ziffer', () => {
    const p = parsePositionLine('16,17 2030 Zuschlag bei Kofferdam 1,0000 1 5,00');
    expect(p).toMatchObject({ ziffer: '2030', multiplier: 1.0, quantity: 1, chargedAmount: 5.0 });
  });

  it('reassembles the reproduction example across its wrapped continuation line', () => {
    // The exact multi-line reproduction from issue #250: the wrapped "36-46 …"
    // continuation must not be read as its own position (Ziffer "36") and
    // instead gets re-attached by the existing continuation-join.
    const text = [
      '16-26, 0065 Optisch-elektronische Abformung (je Kieferhälfte, Diagnose- 2,3000 4 41,40',
      '36-46 und Labormodelle)',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({
      ziffer: '0065',
      multiplier: 2.3,
      quantity: 4,
      chargedAmount: 41.4,
    });
  });

  it('leaves a bare OK/UK region prefix unaffected by tooth-token stripping', () => {
    const p = parsePositionLine('OK 6050 Starke Einengung 3,5000 1 59,05');
    expect(p).toMatchObject({ ziffer: '6050', multiplier: 3.5, quantity: 1, chargedAmount: 59.05 });
  });

  it('reinterprets a bare FDI tooth number as a Zahnangabe via the table lookahead', () => {
    // "16" alone has no separator to strip on its own — only the lookahead
    // (checking that the *next* token "0065" resolves in the GOZ table)
    // decides it is a tooth number here, not the Ziffer.
    const p = parsePositionLine(
      '16 0065 Optisch-elektronische Abformung 2,3000 4 41,40',
      knownZifferIn(gozTable),
    );
    expect(p).toMatchObject({ ziffer: '0065', multiplier: 2.3, quantity: 4, chargedAmount: 41.4 });
  });

  it('does not apply the lookahead without an isKnownZiffer callback', () => {
    const p = parsePositionLine('16 0065 Optisch-elektronische Abformung 2,3000 4 41,40');
    expect(p).toMatchObject({ ziffer: '16' });
  });

  it('keeps a real GOÄ Ziffer at line start even with the lookahead active', () => {
    // "11" (Digitaluntersuchung des Mastdarms …) is a real GOÄ Ziffer that
    // also looks like a plausible FDI tooth number — the lookahead must not
    // fire just because it's in range; it only overrides when the *next*
    // token itself resolves in the table, and here the next token is
    // descriptive text, not a number.
    const p = parsePositionLine(
      '11 Digitaluntersuchung des Mastdarms 2,3 5,36',
      knownZifferIn(goaeTable),
    );
    expect(p).toMatchObject({ ziffer: '11', multiplier: 2.3, chargedAmount: 5.36 });
  });

  // --- Regression: description-less lines must not misfire the lookahead
  // (PR #256 review) ---

  it('does not reclassify a real Ziffer whose units digit is not a valid FDI tooth', () => {
    // "30" (quadrant 3, tooth digit 0) is not a real FDI tooth number, but a
    // contiguous 11-48 range check would have accepted it — and it is a real
    // GOÄ Ziffer (homöopathische Erstanamnese). A quantity-first layout with
    // no Leistungslegende between the Ziffer and the numbers must not lose it.
    const p = parsePositionLine('30 2 2,3 45,00', knownZifferIn(goaeTable));
    expect(p).toMatchObject({ ziffer: '30', quantity: 2, multiplier: 2.3, chargedAmount: 45.0 });
  });

  it('does not reclassify a real Ziffer when the next token is a bare 1-2 digit factor', () => {
    // "11" is a plausible FDI tooth number AND a real GOÄ Ziffer. On a
    // description-less line, the very next token ("5,00" truncated to "5")
    // is really the Faktor, not a schedule code — too short to be one, so the
    // lookahead must not treat "11" as a Zahnangabe.
    const p = parsePositionLine('11 5,00 1 11,66', knownZifferIn(goaeTable));
    expect(p).toMatchObject({ ziffer: '11', quantity: 1, multiplier: 5.0, chargedAmount: 11.66 });
  });

  it('never treats a quadrant-9 number as a plausible FDI tooth', () => {
    // FDI quadrants only go up to 8 — "99" must never enter the lookahead,
    // even though it precedes a known GOZ Ziffer.
    const p = parsePositionLine(
      '99 0065 Optisch-elektronische Abformung 2,3000 4 41,40',
      knownZifferIn(gozTable),
    );
    expect(p).toMatchObject({ ziffer: '99' });
  });

  it('joins an orphaned bare-number amount onto the preceding line', () => {
    const text = [
      '07.05.24 Ä1 Beratung, auch mittels Fernsprecher 2,3000 1',
      '10.72',
      'Ä6 Vollständige Untersuchung eines spez. Organsystems 2,3000 1 13.41',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions).toHaveLength(2);
    expect(positions[0]).toMatchObject({
      ziffer: '1',
      multiplier: 2.3,
      quantity: 1,
      chargedAmount: 10.72,
    });
    expect(positions[1]).toMatchObject({
      ziffer: '6',
      multiplier: 2.3,
      quantity: 1,
      chargedAmount: 13.41,
    });
  });

  it('parses a line where € appears as a separate trailing token', () => {
    // PVS-style invoices print "26,14 €" with the € as a standalone token.
    // Before the fix the trailing-number loop stopped at € and returned null.
    const p = parsePositionLine('800 Eingeh. neurologische Untersuchung 2,30 26,14 €');
    expect(p).toMatchObject({ ziffer: '800', multiplier: 2.3, chargedAmount: 26.14, quantity: 1 });
  });

  it('joins a continuation line with € suffix onto the preceding line', () => {
    // OCR wraps "17,43 €" onto its own line; BARE_NUMBER_RE must match €.
    const text = ['75 Befundbericht 2,30', '17,43 €'].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ ziffer: '75', multiplier: 2.3, chargedAmount: 17.43 });
  });

  it('joins a multi-number continuation line (factor + amount) onto the preceding line', () => {
    // OCR wraps both the factor and amount onto a single continuation line.
    const text = ['5298 Zuschlag bei digitaler Radiographie', '1,00 1,46 €'].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ ziffer: '5298', multiplier: 1.0, chargedAmount: 1.46 });
  });

  it('parses a PVS-style invoice with € tokens, continuation lines, and a Ziffer-less line', () => {
    // Regression test for real PVS Baden-Württemberg invoice format. A line
    // without a leading Ziffer (OCR column-layout failure) that still
    // resolves its own Faktor + Betrag is kept — ziffer: '' — rather than
    // silently dropped (lookupPosition flags it for manual completion).
    const text = [
      '06.03.2026',
      'Beratung, auch mittels Fernsprecher 2,30 10,72 €',
      '800 Eingeh. neurologische Untersuchung 2,30 26,14 €',
      '831 Vegetative Funktionsdiagnostik 2,30 10,72 €',
      '75 Ausführl. Befund- od. Krankheitsbericht 2,30',
      '17,43 €',
      '5298 Zuschlag bei digitaler Radiographie',
      '1,00 1,46 €',
      '410 Ultraschalluntersuchung eines Organes',
      '3,00 34,97 €',
      '420 Ultraschalluntersuchung von bis zu drei 2,30 10,72 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['', '800', '831', '75', '5298', '410', '420']);
    expect(positions[0]).toMatchObject({ multiplier: 2.3, chargedAmount: 10.72 });
    expect(positions[1]).toMatchObject({ multiplier: 2.3, chargedAmount: 26.14 });
    expect(positions[3]).toMatchObject({ ziffer: '75', multiplier: 2.3, chargedAmount: 17.43 });
    expect(positions[4]).toMatchObject({ ziffer: '5298', multiplier: 1.0, chargedAmount: 1.46 });
    expect(positions[5]).toMatchObject({ ziffer: '410', multiplier: 3.0, chargedAmount: 34.97 });
  });

  it('rejects bare-integer boilerplate that happens to end in two numbers', () => {
    // IK-Nummer/Rechnungsnummer/IBAN fragments end in several plain integers
    // (no decimal comma) — must not be mistaken for a Ziffer-less position.
    expect(parsePositionLine('IK-Nummer: 2208 100 11')).toBeNull();
    expect(parsePositionLine('Rechnungsnummer: 32341-001348')).toBeNull();
    expect(parsePositionLine('IBAN: DE45 3006 0601 0001 6832 68')).toBeNull();
  });

  it('merges a two-line wrapped description onto the position above it', () => {
    // "5030 …1,80 37,77 €" wraps its Leistungslegende across two more lines
    // before "5298" starts the next position.
    const text = [
      '5030 Ob.-, Unt.arm, Ellenb., Ober-/Untersch, 1,80 37,77 €',
      'Kniegel, Hand/Fuß, Schulter, Schlüsselb',
      'Beckenteil, Kreuzb.,Hüftgel. 2 Ebenen',
      '5298 Zuschlag bei digitaler Radiographie 1,00 5,25 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['5030', '5298']);
    expect(positions[0]).toMatchObject({
      multiplier: 1.8,
      chargedAmount: 37.77,
      ocrDescription:
        'Ob.-, Unt.arm, Ellenb., Ober-/Untersch, Kniegel, Hand/Fuß, Schulter, Schlüsselb Beckenteil, Kreuzb.,Hüftgel. 2 Ebenen',
    });
  });

  it('merges a one-line wrapped description onto the position above it', () => {
    const text = [
      '5031 Kniegel, Hand/Fuß, Schulter, Schlüsselb Ob.-, Unt.arm, Ellenb., Ober-/Untersch, 1,80 10,49 €',
      'Beckenteil, Kreuzb.,Hüftgel. ergänz.Eb',
      '5298 Zuschlag bei digitaler Radiographie',
      '1,00 1,46 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['5031', '5298']);
    expect(positions[0]?.ocrDescription).toBe(
      'Kniegel, Hand/Fuß, Schulter, Schlüsselb Ob.-, Unt.arm, Ellenb., Ober-/Untersch, Beckenteil, Kreuzb.,Hüftgel. ergänz.Eb',
    );
  });

  it('merges description continuations that follow a bare-number-joined amount', () => {
    // "410 …Organes" has no amount of its own — the bare-number join fills
    // it in first, then the two following text-only lines merge onto it.
    const text = [
      '410 Ultraschalluntersuchung eines Organes',
      '3,00 34,97 €',
      'Sono Knie links und gegenseite zum',
      'Vergleich',
      '420 Ultraschalluntersuchung von bis zu drei 2,30 10,72 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['410', '420']);
    expect(positions[0]).toMatchObject({
      multiplier: 3.0,
      chargedAmount: 34.97,
      ocrDescription:
        'Ultraschalluntersuchung eines Organes Sono Knie links und gegenseite zum Vergleich',
    });
  });

  it('never merges trailing boilerplate after the last position on a page', () => {
    const text = [
      '420 Ultraschalluntersuchung von bis zu drei 2,30 10,72 €',
      'weiteren Organen, je Organe',
      'Bitte wenden!',
      'IBAN: DE45 3006 0601 0001 6832 68',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({
      ziffer: '420',
      ocrDescription: 'Ultraschalluntersuchung von bis zu drei',
    });
  });

  it('never merges a long boilerplate run even when a real position eventually follows', () => {
    // A page footer plus the next page's repeated letterhead/column headers
    // sits between page 1's last item and page 2's first item — far longer
    // than any genuine wrapped Leistungslegende, so must stay unmerged even
    // though a standalone line (the next Ziffer) does eventually arrive.
    const text = [
      '420 Ultraschalluntersuchung von bis zu drei 2,30 10,72 €',
      'weiteren Organen, je Organe',
      'Bitte wenden!',
      'eP',
      'Privatärztliche Verrechnungsstelle IK-Nummer: 2208 100 11 apoBank Düsseldorf',
      'Baden-Württemberg eG Ste IBAN: DE45 3006 0601 0001 6832 68',
      'Anhang: 1',
      'PVS BW',
      '999 Simulierte Position auf Seite 2 2,30 5,00 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['420', '999']);
    expect(positions[0]?.ocrDescription).toBe('Ultraschalluntersuchung von bis zu drei');
  });

  it('applies a standalone Leistungsdatum line forward to the following positions', () => {
    // Regression test for the real PVS invoice: "06.03.2026" prints on its
    // own line before the block of positions it covers (Sammelrechnung
    // convention), rather than as a per-line prefix.
    const text = [
      'Datum Zeit',
      'GOÄ-Ziffer Leistungsbeschreibung Faktor',
      'Betrag €',
      'Anz.',
      '06.03.2026',
      'Beratung, auch mittels Fernsprecher 2,30 10,72 €',
      '800 Eingeh. neurologische Untersuchung 2,30 26,14 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['', '800']);
    expect(positions[0]?.treatmentDate).toBe('2026-03-06');
    expect(positions[1]?.treatmentDate).toBe('2026-03-06');
  });

  it('a later standalone date line supersedes an earlier one', () => {
    const text = [
      '06.03.2026',
      '800 Eingeh. neurologische Untersuchung 2,30 26,14 €',
      '07.03.2026',
      '831 Vegetative Funktionsdiagnostik 2,30 10,72 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions[0]?.treatmentDate).toBe('2026-03-06');
    expect(positions[1]?.treatmentDate).toBe('2026-03-07');
  });

  it('a standalone date line resets pending continuations even when short', () => {
    const text = [
      '5030 Ob.-, Unt.arm, Ellenb., Ober-/Untersch, 1,80 37,77 €',
      'Kniegel, Hand/Fuß, Schulter, Schlüsselb',
      '06.03.2026',
      '5298 Zuschlag bei digitaler Radiographie 1,00 5,25 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['5030', '5298']);
    expect(positions[0]?.ocrDescription).toBe('Ob.-, Unt.arm, Ellenb., Ober-/Untersch,');
    expect(positions[1]?.treatmentDate).toBe('2026-03-06');
  });

  it('an inline date prefix on a position line is not overridden by an earlier standalone date', () => {
    const text = [
      '06.03.2026',
      '07.05.26 800 Eingeh. neurologische Untersuchung 2,30 26,14 €',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions[0]?.treatmentDate).toBe('2026-05-07');
  });

  it('parses a realistic GOÄ/GOZ dental invoice with mixed prefixes and column order', () => {
    const text = [
      '25.01.24 OK 6050 Starke Einengung der Stützzonen. 3,5000 1 59,05',
      'UK 6050 Starke Einengung der Stützzonen. 3,5000 1 59,05',
      '6080 Einstellung der Kiefer, hoher Umfang 2,3000 1 38,81',
      'Ä1 Beratung, auch telefonisch 2,3000 1 10,72',
      'Ä5 Symptombezogene Untersuchung 2,3000 1 10,72',
      '4020 Lokalbehandlung von Mundschleimhauterkrankungen 2,3000 1 5,82',
      'Zwischensumme Honorar: 184,17',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.ziffer)).toEqual(['6050', '6050', '6080', '1', '5', '4020']);
    expect(positions[0]).toMatchObject({ multiplier: 3.5, quantity: 1, chargedAmount: 59.05 });
    expect(positions[3]).toMatchObject({
      ziffer: '1',
      multiplier: 2.3,
      quantity: 1,
      chargedAmount: 10.72,
    });
  });
});

// ---------------------------------------------------------------------------
// §9-GOZ Praxislabor summary + Eigenlabor-/Materialbeleg section (issue #251)
// ---------------------------------------------------------------------------

describe('Material-/Laborkosten & Eigenlabor-/Materialbeleg (issue #251)', () => {
  it('matches the §9-GOZ summary line and reads its amount + description', () => {
    expect(
      matchMaterialLaborSummary('Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91'),
    ).toEqual({ amount: 1001.91, description: 'Auslagen nach §9 GOZ gemäß Praxislaborbeleg' });
  });

  it('matches spelling variants (no §, no colon, other Beleg wording)', () => {
    expect(
      matchMaterialLaborSummary('Auslagen nach 9 GOZ gemäß beiliegendem Beleg 104,50'),
    ).toMatchObject({ amount: 104.5 });
    expect(matchMaterialLaborSummary('Auslagen nach § 9 GOZ 250,00')?.amount).toBe(250);
  });

  it('matches "gemäß"/"gem." and an "Abs. n" between § 9 and GOZ (issue #259)', () => {
    expect(
      matchMaterialLaborSummary('Auslagen gemäß § 9 GOZ lt. beiliegendem Beleg 104,50'),
    ).toMatchObject({ amount: 104.5 });
    expect(matchMaterialLaborSummary('Auslagen gem. §9 GOZ: 55,00')?.amount).toBe(55);
    expect(matchMaterialLaborSummary('Auslagen nach § 9 Abs. 1 GOZ 250,00')).toEqual({
      amount: 250,
      description: 'Auslagen nach § 9 Abs. 1 GOZ',
    });
  });

  it('takes the last amount of the line, so a Belegnummer after "GOZ" does not break the match (issue #259)', () => {
    expect(
      matchMaterialLaborSummary('Auslagen nach §9 GOZ gemäß Beleg Nr. 2026-042: 1.001,91'),
    ).toEqual({
      amount: 1001.91,
      description: 'Auslagen nach §9 GOZ gemäß Beleg Nr. 2026-042',
    });
  });

  it('returns null for lines that are not a §9-GOZ summary', () => {
    expect(matchMaterialLaborSummary('Auslagen nach §10 GOÄ (Porto) 1,00 3,50')).toBeNull();
    expect(matchMaterialLaborSummary('0009 2 Modell aus Kunststoff 19,25 38,50')).toBeNull();
  });

  it('recognises Eigenlabor-/Materialbeleg section markers, but not the §9 summary line', () => {
    expect(isBelegSectionMarker('EIGENLABOR- UND MATERIALBELEG')).toBe(true);
    expect(isBelegSectionMarker('Anlage zu Rg.-Nr. 2026-042')).toBe(true);
    expect(isBelegSectionMarker('Dieser Beleg dient nur Ihrer Information')).toBe(true);
    expect(isBelegSectionMarker('nur zur Information')).toBe(true);
    expect(isBelegSectionMarker('6080 Einstellung der Kiefer 2,3000 1 38,81')).toBe(false);
    // The §9 summary line mentions "Praxislaborbeleg" but is handled as a summary,
    // not treated as the start of the informational section.
    expect(
      matchMaterialLaborSummary('Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91'),
    ).not.toBeNull();
  });

  it('turns the §9-GOZ summary line into exactly one Material-/Laborkosten Sammelposition', () => {
    const text = [
      '6080 Einstellung der Kiefer 2,3000 1 38,81',
      'Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions).toHaveLength(2);
    expect(positions[1]).toMatchObject({
      ziffer: '',
      quantity: 1,
      multiplier: 1,
      chargedAmount: 1001.91,
      nonScheduleCategory: 'Material-/Laborkosten',
    });
  });

  it('does not treat a summary line with a Belegnummer as a section marker — following positions survive (issue #259)', () => {
    const text = [
      '6080 Einstellung der Kiefer 2,3000 1 38,81',
      // "Praxislaborbeleg" is a section-marker word — only the (now matching)
      // summary detection keeps this line from truncating everything below it.
      'Auslagen nach §9 GOZ gemäß Praxislaborbeleg Nr. 2026-042: 1.001,91',
      '6100 Eingliederung eines Klebebrackets 2,3000 1 12,64',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    expect(positions.map((p) => p.nonScheduleCategory ?? p.ziffer)).toEqual([
      '6080',
      'Material-/Laborkosten',
      '6100',
    ]);
    expect(positions[1]?.chargedAmount).toBe(1001.91);
  });

  it('keeps only the first of two identical §9 summary lines (Seitenübertrag) but both of two distinct ones (issue #259)', () => {
    const duplicated = [
      '6080 Einstellung der Kiefer 2,3000 1 38,81',
      'Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91',
      '6100 Eingliederung eines Klebebrackets 2,3000 1 12,64',
      'Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91',
    ].join('\n');
    expect(
      extractPositions(duplicated.split('\n')).filter(
        (p) => p.nonScheduleCategory === 'Material-/Laborkosten',
      ),
    ).toHaveLength(1);

    const distinct = [
      'Auslagen nach §9 GOZ (Eigenlabor) 104,50',
      'Auslagen nach §9 GOZ (Fremdlabor) 250,00',
    ].join('\n');
    expect(extractPositions(distinct.split('\n')).map((p) => p.chargedAmount)).toEqual([
      104.5, 250,
    ]);
  });

  it('extracts no positions from an attached Eigenlabor-/Materialbeleg', () => {
    const text = [
      '6080 Einstellung der Kiefer 2,3000 1 38,81',
      'Auslagen nach §9 GOZ gemäß Praxislaborbeleg: 1.001,91',
      '',
      'EIGENLABOR- UND MATERIALBELEG',
      'Anlage zu Rg.-Nr. 2026-042 — Dieser Beleg dient nur Ihrer Information',
      '13.04.26 0009 2 Modell aus Kunststoff 19,25 38,50',
      '0304 10 Zahn radieren (alle Halteklammern; je Zahn) 5,28 52,80',
      '7343 2 Doppelplatten-Führungssporn 54,20 108,40',
    ].join('\n');
    const positions = extractPositions(text.split('\n'));
    // 1 honorar position + 1 Material-/Laborkosten summary — no BEB/BEL pseudo-positions.
    expect(positions).toHaveLength(2);
    expect(positions.map((p) => p.nonScheduleCategory ?? p.ziffer)).toEqual([
      '6080',
      'Material-/Laborkosten',
    ]);
  });

  it('lookupPosition passes a Material-/Laborkosten Sammelposition through as valid, Anzahl × Basis', () => {
    const table = makeTable([]);
    const parsed = look(
      {
        ziffer: '',
        quantity: 1,
        multiplier: 1,
        chargedAmount: 1001.91,
        raw: 'Auslagen nach §9 GOZ …: 1.001,91',
        nonScheduleCategory: 'Material-/Laborkosten',
      },
      table,
    );
    expect(parsed).toMatchObject({
      isValid: true,
      known: false,
      chargedAmount: 1001.91,
      baseAmount: 1001.91,
      benefitCategory: null,
      nonScheduleCategory: 'Material-/Laborkosten',
      flags: [],
    });
  });
});

// ---------------------------------------------------------------------------
// §5 per-position validation
// ---------------------------------------------------------------------------

describe('lookupPosition — §5 multiplier limits (all four categories)', () => {
  const table = makeTable([
    entry('1', { category: 'default', maxMultiplier: 2.3 }),
    entry('500', { category: 'technical', maxMultiplier: 1.8 }),
    entry('437', { category: 'lab', maxMultiplier: 1.15 }),
    entry('1000', { category: 'inpatient', maxMultiplier: 1.8 }),
  ]);

  const cases: Array<[string, number, boolean]> = [
    ['1', 2.3, true],
    ['1', 2.31, false],
    ['500', 1.8, true],
    ['500', 2.5, false],
    ['437', 1.15, true],
    ['437', 1.3, false],
    ['1000', 1.8, true],
    ['1000', 1.9, false],
  ];

  it.each(cases)('Ziffer %s at factor %s → valid=%s', (ziffer, multiplier, valid) => {
    const p = look({ ziffer, quantity: 1, multiplier, chargedAmount: 0, raw: '' }, table);
    expect(p.isValid).toBe(valid);
    if (!valid) {
      expect(p.flags[0]?.code).toBe('multiplier_exceeds_limit');
      expect(p.flags[0]?.reason).toContain('§5 GOÄ');
    }
  });

  it('copies baseAmount, category and maxMultiplier from the entry', () => {
    const p = look({ ziffer: '1', quantity: 1, multiplier: 2.3, chargedAmount: 0, raw: '' }, table);
    expect(p).toMatchObject({
      baseAmount: 5.83,
      category: 'default',
      maxMultiplier: 2.3,
      known: true,
    });
  });

  it('falls back to the category regelhoechstsatz when the entry has no maxMultiplier', () => {
    const t = makeTable([
      entry('1', { category: 'lab', maxMultiplier: undefined as unknown as number }),
    ]);
    const p = look({ ziffer: '1', quantity: 1, multiplier: 1.3, chargedAmount: 0, raw: '' }, t);
    expect(p.isValid).toBe(false);
    expect(p.flags[0]?.code).toBe('multiplier_exceeds_limit');
  });

  it('does not flag when neither the entry nor the category sets a limit', () => {
    const t = makeTable([entry('1', { maxMultiplier: undefined as unknown as number })]);
    t.multiplierLimits.default = { regelhoechstsatz: null, hoechstsatz: null };
    const p = look({ ziffer: '1', quantity: 1, multiplier: 9, chargedAmount: 0, raw: '' }, t);
    expect(p.isValid).toBe(true);
  });
});

describe('lookupPosition — unknown Ziffern', () => {
  const table = makeTable([entry('1')]);

  it('flags unknown Ziffern without crashing', () => {
    const p = look(
      { ziffer: '9999', quantity: 1, multiplier: 2.3, chargedAmount: 0, raw: '' },
      table,
    );
    expect(p.known).toBe(false);
    expect(p.isValid).toBe(false);
    expect(p.baseAmount).toBeNull();
    expect(p.category).toBeNull();
    expect(p.flags[0]?.code).toBe('unknown_ziffer');
  });

  it('matches despite leading zeros', () => {
    const p = look(
      { ziffer: '0001', quantity: 1, multiplier: 2.3, chargedAmount: 0, raw: '' },
      table,
    );
    expect(p.known).toBe(true);
  });

  it('flags a Ziffer-less fallback position instead of looking it up', () => {
    const p = look(
      { ziffer: '', quantity: 1, multiplier: 2.3, chargedAmount: 10.72, raw: '' },
      table,
    );
    expect(p.known).toBe(false);
    expect(p.isValid).toBe(false);
    expect(p.baseAmount).toBeNull();
    expect(p.flags[0]?.code).toBe('ziffer_not_detected');
    expect(p.chargedAmount).toBe(10.72);
  });
});

describe('lookupPosition — fixedFactor entries', () => {
  const fixed: Constraint = {
    type: 'fixedFactor',
    factor: 1,
    sourceText: 'nur mit dem einfachen Gebührensatz',
  };
  const table = makeTable([entry('52', { constraints: [fixed] })]);

  it('accepts the exact fixed factor (and skips the §5 limit check)', () => {
    const p = look({ ziffer: '52', quantity: 1, multiplier: 1, chargedAmount: 0, raw: '' }, table);
    expect(p.isValid).toBe(true);
  });

  it('flags a deviating factor', () => {
    const p = look(
      { ziffer: '52', quantity: 1, multiplier: 2.3, chargedAmount: 0, raw: '' },
      table,
    );
    expect(p.isValid).toBe(false);
    expect(p.flags[0]?.code).toBe('fixed_factor_mismatch');
  });
});

describe('lookupPosition — charged amount against Basis × Faktor × Anzahl', () => {
  const table = makeTable([
    entry('1'),
    entry('5298', { baseAmount: 0 }),
    entry('70', { constraints: [{ type: 'fixedFactor', factor: 1, sourceText: 'fest' }] }),
  ]);
  const raw = { ziffer: '1', quantity: 1, multiplier: 2.3, chargedAmount: 13.41, raw: '' };
  const codes = (p: ParsedPosition) => p.flags.map((f) => f.code);

  it('accepts the calculated amount', () => {
    expect(look(raw, table).isValid).toBe(true);
  });

  it('flags a deviating amount and explains the calculation', () => {
    const p = look({ ...raw, chargedAmount: 18.41 }, table);
    expect(p.isValid).toBe(false);
    expect(codes(p)).toEqual(['amount_mismatch']);
    expect(p.flags[0]?.reason).toContain('passt nicht zur Ziffer');
  });

  it('also checks positions with a fixed factor', () => {
    const p = look({ ...raw, ziffer: '70', multiplier: 1, chargedAmount: 8.53 }, table);
    expect(codes(p)).toEqual(['amount_mismatch']);
  });

  it('skips Ziffern without a fee of their own and unknown Ziffern', () => {
    expect(look({ ...raw, ziffer: '5298', multiplier: 1 }, table).isValid).toBe(true);
    expect(codes(look({ ...raw, ziffer: '9999' }, table))).toEqual(['unknown_ziffer']);
  });
});

describe('extractPrintedTotal', () => {
  it.each([
    ['Rechnungsbetrag: 80,83 EUR', 80.83],
    ['Rechnungsbetrag in EUR    1.234,56', 1234.56],
    ['Endbetrag € 107.40', 107.4],
    ['Gesamtsumme 107,40 €', 107.4],
    ['Bitte überweisen Sie den Gesamtbetrag von 107,40 € bis zum 15.08.2026.', 107.4],
    ['Zu zahlender Betrag: 107,40 €', 107.4],
    ['Überweisungsbetrag 107,40', 107.4],
    ['Summe: 21,44', 21.44],
    ['Gesamt EUR 21,44', 21.44],
  ])('reads "%s"', (line, expected) => {
    expect(extractPrintedTotal(`Praxis Dr. med. Test\n${line}\nIBAN DE02 1203`)).toBe(expected);
  });

  it('reads an amount OCR put on the line below its label', () => {
    expect(extractPrintedTotal('Rechnungsbetrag\n107,40 €')).toBe(107.4);
  });

  it.each([
    'Zwischensumme 95,47',
    'Übertrag 95,47',
    'Summe Seite 1: 95,47',
    'Summe GOÄ 95,47',
    'Rechnungsbetrag zahlbar bis 14.08.2026',
    'Rechnungsbetrag fällig am 14.08.26',
    'Rechnungsbetrag zzgl. 19,00 % MwSt.',
    'Bei Verzug des Rechnungsbetrages fallen 5,00 € Mahngebühr an',
    'Rechnungsbetrag 0,00',
    '1  Beratung  2,3  10,72',
  ])('does not read "%s" as the total', (line) => {
    expect(extractPrintedTotal(line)).toBeNull();
  });

  it('prefers the most specific label, wherever it is printed', () => {
    expect(
      extractPrintedTotal(
        ['Rechnungsbetrag 500,00', 'Gesamtbetrag Labor 80,00', 'Zahlbetrag 400,00'].join('\n'),
      ),
    ).toBe(500);
  });

  it('takes the last total of a multi-page invoice', () => {
    expect(extractPrintedTotal('Summe 95,47\nSeite 2\nSumme 107,40')).toBe(107.4);
  });

  it('ignores an attached Eigenlabor-/Materialbeleg', () => {
    expect(
      extractPrintedTotal(
        ['Rechnungsbetrag 900,00', 'Eigenlaborbeleg', 'Rechnungsbetrag 104,50'].join('\n'),
      ),
    ).toBe(900);
  });

  it('stays fast on adversarial input', () => {
    const start = Date.now();
    extractPrintedTotal(`Rechnungsbetrag${' '.repeat(50_000)}x`);
    extractPrintedTotal('Rechnungsbetrag '.repeat(5_000));
    extractPrintedTotal(`Summe ${'9'.repeat(50_000)}`);
    extractPrintedTotal(`zu ${'zu '.repeat(20_000)}`);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('isAuslagenersatzDescription — §10 GOÄ Auslagenersatz', () => {
  it('detects Porto/Versandkosten keywords', () => {
    expect(isAuslagenersatzDescription('Portopauschale')).toBe(true);
    expect(isAuslagenersatzDescription('Versandkosten')).toBe(true);
    expect(isAuslagenersatzDescription('Versandmaterial')).toBe(true);
    expect(isAuslagenersatzDescription('Verpackung und Versand')).toBe(true);
    expect(isAuslagenersatzDescription('Postgebühren')).toBe(true);
  });

  it('returns false for ordinary descriptions', () => {
    expect(isAuslagenersatzDescription('Beratung, auch mittels Fernsprecher')).toBe(false);
    expect(isAuslagenersatzDescription(null)).toBe(false);
    expect(isAuslagenersatzDescription(undefined)).toBe(false);
  });
});

describe('lookupPosition — GOT (no §5 threshold, flags only above the absolute max)', () => {
  it('accepts a high factor up to the GOT maximum and flags above it', () => {
    const ok = look(
      { ziffer: '1', quantity: 1, multiplier: 3, chargedAmount: 0, raw: '' },
      gotTable,
    );
    expect(ok.isValid).toBe(true);
    const bad = look(
      { ziffer: '1', quantity: 1, multiplier: 3.5, chargedAmount: 0, raw: '' },
      gotTable,
    );
    expect(bad.isValid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Whole-invoice constraint validation
// ---------------------------------------------------------------------------

describe('validateInvoice — excludes (symmetric)', () => {
  const ex: Constraint = {
    type: 'excludes',
    ziffern: ['30'],
    sourceText: 'Nr. 4 ist neben Nr. 30 nicht berechnungsfähig.',
  };

  it('detects a conflict when the edge is stored on the queried Ziffer', () => {
    const table = makeTable([entry('4', { constraints: [ex] }), entry('30')]);
    const v = validateInvoice([pos('4', table), pos('30', table)], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('excludes');
    expect(v[0]?.ziffern.sort()).toEqual(['30', '4']);
    expect(v[0]?.sourceText).toContain('nicht berechnungsfähig');
  });

  it('detects the same conflict when the edge is stored on the other Ziffer', () => {
    const exOnOther: Constraint = {
      type: 'excludes',
      ziffern: ['4'],
      sourceText: 'Nr. 30 neben Nr. 4 …',
    };
    const table = makeTable([entry('4'), entry('30', { constraints: [exOnOther] })]);
    const v = validateInvoice([pos('4', table), pos('30', table)], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.ziffern.sort()).toEqual(['30', '4']);
  });

  it('ignores a self-referential excludes edge', () => {
    const t = makeTable([
      entry('1', { constraints: [{ type: 'excludes', ziffern: ['1'], sourceText: 'x' }] }),
    ]);
    expect(validateInvoice([pos('1', t)], t)).toHaveLength(0);
  });

  it('does not flag when only one side of the pair is present', () => {
    const table = makeTable([entry('4', { constraints: [ex] }), entry('30')]);
    expect(validateInvoice([pos('4', table)], table)).toHaveLength(0);
  });

  it('reports each conflicting pair once, not per stored edge', () => {
    const a: Constraint = { type: 'excludes', ziffern: ['30'], sourceText: 'A' };
    const b: Constraint = { type: 'excludes', ziffern: ['4'], sourceText: 'B' };
    const table = makeTable([entry('4', { constraints: [a] }), entry('30', { constraints: [b] })]);
    expect(validateInvoice([pos('4', table), pos('30', table)], table)).toHaveLength(1);
  });

  it('does not flag an excludes pair billed on different treatment days', () => {
    const table = makeTable([entry('4', { constraints: [ex] }), entry('30')]);
    const v = validateInvoice(
      [
        pos('4', table, { treatmentDate: '2026-06-15' }),
        pos('30', table, { treatmentDate: '2026-06-19' }),
      ],
      table,
    );
    expect(v).toHaveLength(0);
  });

  it('flags an excludes pair billed on the same treatment day', () => {
    const table = makeTable([entry('4', { constraints: [ex] }), entry('30')]);
    const v = validateInvoice(
      [
        pos('4', table, { treatmentDate: '2026-06-15' }),
        pos('30', table, { treatmentDate: '2026-06-15' }),
      ],
      table,
    );
    expect(v).toHaveLength(1);
    expect(v[0]?.ziffern.sort()).toEqual(['30', '4']);
  });

  it('flags only the same-day positions when one Ziffer also appears on another day', () => {
    const table = makeTable([entry('4', { constraints: [ex] }), entry('30')]);
    const positions = [
      pos('4', table, { treatmentDate: '2026-06-15' }), // idx 0
      pos('30', table, { treatmentDate: '2026-06-15' }), // idx 1
      pos('30', table, { treatmentDate: '2026-06-19' }), // idx 2 — different day
    ];
    const v = validateInvoice(positions, table);
    expect(v).toHaveLength(1);
    expect(v[0]?.positionIndices).toEqual([0, 1]);
  });

  it('flags conservatively when a position has no treatment date', () => {
    const table = makeTable([entry('4', { constraints: [ex] }), entry('30')]);
    const v = validateInvoice(
      [pos('4', table, { treatmentDate: null }), pos('30', table, { treatmentDate: '2026-06-19' })],
      table,
    );
    expect(v).toHaveLength(1);
  });
});

describe('validateInvoice — mutualExclusion group', () => {
  const group: ConstraintGroup = {
    id: 'excl-271-276',
    type: 'mutualExclusion',
    members: ['271', '272', '273', '274', '275', '276'],
    sourceText:
      'Die Leistungen nach den Nummern 271 bis 276 sind nicht nebeneinander berechnungsfähig.',
  };
  const table = makeTable(
    ['271', '272', '273', '274', '275', '276'].map((z) => entry(z)),
    [group],
  );

  it('flags any two present members and cites the rule id', () => {
    const v = validateInvoice([pos('271', table), pos('274', table)], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.ruleId).toBe('excl-271-276');
    expect(v[0]?.sourceText).toContain('271 bis 276');
  });

  it('flags every pair among three present members', () => {
    const v = validateInvoice([pos('271', table), pos('274', table), pos('276', table)], table);
    expect(v).toHaveLength(3);
  });

  it('does not flag a single present member', () => {
    expect(validateInvoice([pos('271', table)], table)).toHaveLength(0);
  });
});

describe('validateInvoice — requires (surcharge needs a base number)', () => {
  const req: Constraint = {
    type: 'requires',
    anyOf: ['100', '101'],
    sourceText: 'Zuschlag zu den Leistungen nach den Nummern 100 oder 101',
  };
  const table = makeTable([
    entry('102', { isSurcharge: true, constraints: [req] }),
    entry('100'),
    entry('101'),
  ]);

  it('passes when a base number is present', () => {
    expect(validateInvoice([pos('102', table), pos('100', table)], table)).toHaveLength(0);
  });

  it('flags when no base number is present', () => {
    const v = validateInvoice([pos('102', table)], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('requires');
    expect(v[0]?.sourceText).toContain('Zuschlag');
  });
});

describe('validateInvoice — componentOf', () => {
  const comp: Constraint = {
    type: 'componentOf',
    ziffern: ['270'],
    sourceText: '… ist Bestandteil der Leistung nach Nummer 270',
  };
  const table = makeTable([entry('200', { constraints: [comp] }), entry('270')]);

  it('flags when the including service is also billed', () => {
    const v = validateInvoice([pos('200', table), pos('270', table)], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('componentOf');
    expect(v[0]?.positionIndices).toEqual([0, 1]);
  });

  it('passes when the including service is absent', () => {
    expect(validateInvoice([pos('200', table)], table)).toHaveLength(0);
  });
});

describe('validateInvoice — maxFrequency', () => {
  const freq: Constraint = {
    type: 'maxFrequency',
    count: 1,
    scope: 'case',
    sourceText: 'im Behandlungsfall nur einmal',
  };
  const table = makeTable([entry('1', { constraints: [freq] })]);

  it('passes at the allowed count', () => {
    expect(validateInvoice([pos('1', table)], table)).toHaveLength(0);
  });

  it('flags when the summed quantity exceeds the limit', () => {
    const v = validateInvoice([pos('1', table, { quantity: 2 })], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('maxFrequency');
    expect(v[0]?.message).toContain('im Behandlungsfall');
  });

  it('sums quantity across repeated lines', () => {
    const v = validateInvoice([pos('1', table), pos('1', table)], table);
    expect(v).toHaveLength(1);
  });

  const scopeCases: Array<[string, string]> = [
    ['session', 'je Sitzung'],
    ['day', 'je Behandlungstag'],
    ['case', 'im Behandlungsfall'],
    ['occasion', 'je Inanspruchnahme'],
    ['year', 'je Jahr'],
    ['lifetime', 'je Lebenszeit'],
    ['implant', 'je implant'],
  ];

  it.each(scopeCases)('renders the German label for scope %s', (scope, label) => {
    const t = makeTable([
      entry('1', { constraints: [{ type: 'maxFrequency', count: 1, scope, sourceText: 'x' }] }),
    ]);
    const v = validateInvoice([pos('1', t, { quantity: 2 })], t);
    expect(v[0]?.message).toContain(label);
  });
});

describe('validateInvoice — maxAmount group (Höchstwert)', () => {
  const group: ConstraintGroup = {
    id: 'hoechstwert-3630-3631',
    type: 'maxAmount',
    members: ['3630', '3631'],
    amount: 11.66,
    scope: 'case',
    sourceText: 'Höchstwert für die Untersuchungen nach den Nummern 3630, 3631',
  };
  const table = makeTable(
    [entry('3630', { baseAmount: 6 }), entry('3631', { baseAmount: 6 })],
    [group],
  );

  it('passes under the cap', () => {
    expect(validateInvoice([pos('3630', table)], table)).toHaveLength(0);
  });

  it('ignores the group when no member is present', () => {
    expect(validateInvoice([pos('9999', table)], table)).toHaveLength(0);
  });

  it('flags when the summed 1.0× basis exceeds the cap', () => {
    const v = validateInvoice([pos('3630', table), pos('3631', table)], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('maxAmount');
    expect(v[0]?.ruleId).toBe('hoechstwert-3630-3631');
  });
});

describe('validateInvoice — minDuration', () => {
  const dur: Constraint = {
    type: 'minDuration',
    minutes: 20,
    sourceText: 'Mindestdauer 20 Minuten',
  };
  const table = makeTable([entry('3', { constraints: [dur] })]);

  it('flags a too-short duration', () => {
    const v = validateInvoice([pos('3', table, { durationMinutes: 10 })], table);
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('minDuration');
  });

  it('passes a sufficient duration', () => {
    expect(validateInvoice([pos('3', table, { durationMinutes: 25 })], table)).toHaveLength(0);
  });

  it('skips the check when no duration is known', () => {
    expect(validateInvoice([pos('3', table)], table)).toHaveLength(0);
  });
});

describe('validateInvoice — ageLimit', () => {
  const ageMax: Constraint = {
    type: 'ageLimit',
    maxAgeYears: 4,
    sourceText: 'bei Kindern bis zum vollendeten 4. Lebensjahr',
  };
  const ageMin: Constraint = {
    type: 'ageLimit',
    minAgeYears: 18,
    sourceText: 'ab dem 18. Lebensjahr',
  };
  const table = makeTable([
    entry('30', { constraints: [ageMax] }),
    entry('40', { constraints: [ageMin] }),
  ]);

  it('flags a patient over the max age', () => {
    const v = validateInvoice([pos('30', table)], table, { patientAgeYears: 10 });
    expect(v).toHaveLength(1);
    expect(v[0]?.type).toBe('ageLimit');
  });

  it('passes a patient within the max age', () => {
    expect(validateInvoice([pos('30', table)], table, { patientAgeYears: 3 })).toHaveLength(0);
  });

  it('flags a patient under a minimum age', () => {
    expect(validateInvoice([pos('40', table)], table, { patientAgeYears: 12 })).toHaveLength(1);
  });

  it('skips the check when the age is unknown', () => {
    expect(validateInvoice([pos('30', table)], table)).toHaveLength(0);
  });
});

describe('validatePositions', () => {
  const ex: Constraint = {
    type: 'excludes',
    ziffern: ['30'],
    sourceText: 'Nr. 1 neben Nr. 30 nicht berechnungsfähig.',
  };
  const table = makeTable([entry('1', { constraints: [ex] }), entry('30')]);

  it('rolls a whole-invoice violation into every position it involves', () => {
    const positions = [pos('1', table), pos('30', table)];
    const { positions: merged, violations } = validatePositions(
      positions,
      new Map([['GOÄ', { table, index: buildIndex(table) }]]),
    );

    expect(violations).toHaveLength(1);
    expect(merged[0]?.isValid).toBe(false);
    expect(merged[0]?.flags.at(-1)).toMatchObject({ code: 'constraint_violation' });
    expect(merged[1]?.isValid).toBe(false);
  });

  it('leaves per-position flags untouched when there is no violation', () => {
    const positions = [pos('1', table)];
    const { positions: merged, violations } = validatePositions(
      positions,
      new Map([['GOÄ', { table, index: buildIndex(table) }]]),
    );

    expect(violations).toHaveLength(0);
    expect(merged[0]).toBe(positions[0]); // unchanged reference, not just unchanged value
  });

  it('does not cross-check positions from a different schedule', () => {
    const gozTable = makeTable([entry('30')], [], 'GOZ');
    const positions = [pos('1', table), pos('30', gozTable)];
    const { violations } = validatePositions(
      positions,
      new Map([
        ['GOÄ', { table, index: buildIndex(table) }],
        ['GOZ', { table: gozTable, index: buildIndex(gozTable) }],
      ]),
    );

    expect(violations).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// End-to-end + real-table integration
// ---------------------------------------------------------------------------

describe('parseInvoice — end to end on a synthetic table', () => {
  const ex: Constraint = {
    type: 'excludes',
    ziffern: ['30'],
    sourceText: 'Nr. 1 neben Nr. 30 nicht berechnungsfähig.',
  };
  const table = makeTable([entry('1', { constraints: [ex] }), entry('30')]);
  const text = [
    'Praxis Dr. med. Test',
    'Rechnungsnummer: R-1',
    'Rechnungsdatum: 27.06.2026',
    '1    Beratung      2,3    10,72',
    '30   Akupunktur    9,9    99,00',
  ].join('\n');

  const invoice = parseInvoice(text, table);

  it('fills the header fields', () => {
    expect(invoice).toMatchObject({
      feeSchedule: 'GOÄ',
      invoiceDate: '2026-06-27',
      invoiceNumber: 'R-1',
    });
  });

  it('leaves paymentDueDate null when the invoice states no Zahlungsziel', () => {
    expect(invoice.paymentDueDate).toBeNull();
  });

  it('fills paymentDueDate from a stated term (#288)', () => {
    const withTerm = parseInvoice(`${text}\nZahlbar innerhalb 14 Tagen ohne Abzug.`, table);
    expect(withTerm.paymentDueDate).toBe('2026-07-11');
  });

  it('parses positions and sums the total', () => {
    expect(invoice.positions).toHaveLength(2);
    expect(invoice.totalAmount).toBe(109.72);
  });

  it('reads the printed total independently of the positions', () => {
    expect(invoice.printedTotal).toBeNull();
    const withTotal = parseInvoice(`${text}\nRechnungsbetrag: 121,65 EUR`, table);
    expect(withTotal.printedTotal).toBe(121.65);
    expect(withTotal.totalAmount).toBe(109.72);
  });

  it('reads the rest of the invoice when one date on it is misread', () => {
    const misread = parseInvoice(
      `${text}\nBehandelte Person: Mia Mustermann *24.08.201 3\nBitte bis zum 27.07.2026 überweisen`,
      table,
    );
    expect(misread).toMatchObject({ invoiceDate: '2026-06-27', totalAmount: 109.72 });
    expect(misread.positions).toHaveLength(2);
  });

  it('takes a misread treatment date for an unknown date, not for a Ziffer', () => {
    const lines = [
      'Rechnungsdatum: 27.06.2026',
      '12.06.2026',
      '1    Beratung      2,3    10,72',
      '13.06.202',
      '1    Beratung      2,3    10,72',
      '14.06.202 30   Akupunktur    2,3    99,00',
    ];
    expect(
      parseInvoice(lines.join('\n'), table).positions.map((p) => [p.ziffer, p.treatmentDate]),
    ).toEqual([
      ['1', '2026-06-12'],
      ['1', null],
      ['30', null],
    ]);
  });

  it('flags the §5 overrun on the second line', () => {
    expect(invoice.positions[1]?.isValid).toBe(false);
    expect(invoice.positions[1]?.flags[0]?.code).toBe('multiplier_exceeds_limit');
  });

  it('reports the cross-number excludes violation', () => {
    expect(invoice.violations.some((v) => v.type === 'excludes')).toBe(true);
  });
});

describe('parseInvoice — FDI tooth-region Tabellen-Lookahead wiring (issue #250)', () => {
  it('resolves a bare tooth number followed by a known GOZ Ziffer end-to-end', () => {
    const text = [
      'Zahnarztpraxis Dr. med. Test',
      'Rechnungsnummer: R-2',
      'Rechnungsdatum: 27.06.2026',
      '16 0065 Optisch-elektronische Abformung 2,3000 4 41,40',
    ].join('\n');

    const invoice = parseInvoice(text, gozTable);

    expect(invoice.positions).toHaveLength(1);
    expect(invoice.positions[0]).toMatchObject({
      ziffer: '0065',
      normalizedZiffer: '65',
      known: true,
      multiplier: 2.3,
      quantity: 4,
      chargedAmount: 41.4,
    });
  });
});

describe('integration with the generated GOÄ table', () => {
  it('looks up a known Ziffer and flags an over-limit factor', () => {
    const p = look(
      { ziffer: '1', quantity: 1, multiplier: 3.5, chargedAmount: 0, raw: '' },
      goaeTable,
    );
    expect(p.known).toBe(true);
    expect(p.baseAmount).toBeGreaterThan(0);
    expect(p.isValid).toBe(false);
  });

  it('detects the real 1829 / 1829a mutual-exclusion group', () => {
    const positions = [
      look({ ziffer: '1829', quantity: 1, multiplier: 1.8, chargedAmount: 0, raw: '' }, goaeTable),
      look({ ziffer: '1829a', quantity: 1, multiplier: 1.8, chargedAmount: 0, raw: '' }, goaeTable),
    ];
    const v = validateInvoice(positions, goaeTable);
    expect(v.some((x) => x.type === 'excludes' && x.ruleId === 'excl-1829-1829a')).toBe(true);
  });

  it('detects previously-dropped fee-less billing numbers (GOÄ 5298 + the lab Katalog)', () => {
    // Percentage surcharge: point-less, priced 0, but detectable and carrying its
    // "requires a base position" rule — the concrete "5298 not detected" regression.
    const e5298 = goaeTable.entries['5298'];
    expect(e5298).toBeDefined();
    expect(e5298?.points).toBeNull();
    expect(e5298?.baseAmount).toBe(0);
    expect(e5298?.isSurcharge).toBe(true);
    expect(e5298?.constraints?.some((c) => c.type === 'requires')).toBe(true);
    const s = look(
      { ziffer: '5298', quantity: 1, multiplier: 1, chargedAmount: 0, raw: '' },
      goaeTable,
    );
    expect(s.known).toBe(true);
    expect(s.flags.some((f) => f.code === 'unknown_ziffer')).toBe(false);

    // Lab "Katalog" analyte: a real billing number priced from its method-header
    // rate (60 points → 3.50 EUR), category derived as lab (§5 Teil M).
    const lab = look(
      { ziffer: '3504', quantity: 1, multiplier: 1.15, chargedAmount: 0, raw: '' },
      goaeTable,
    );
    expect(lab.known).toBe(true);
    expect(lab.category).toBe('lab');
    expect(lab.baseAmount).toBeGreaterThan(0);

    // The laser surcharge 441 is likewise now detectable.
    expect(
      look({ ziffer: '441', quantity: 1, multiplier: 1, chargedAmount: 0, raw: '' }, goaeTable)
        .known,
    ).toBe(true);
  });

  it('parses a realistic GOÄ invoice without crashing on noise', () => {
    const text = [
      'Gemeinschaftspraxis Dr. med. Mustermann & Kollegen',
      'Beispielweg 3 · 80331 München',
      'Rechnung Nr. 2026/04711   vom 27.06.2026',
      '',
      'Pos  Leistung                       Faktor  Betrag',
      '1    Beratung                       2,3     10,72',
      '3    Eingehende Beratung            2,3     20,11',
      '9999 Unbekannte Ziffer              2,3     50,00',
      '',
      'Rechnungsbetrag: 80,83 EUR',
    ].join('\n');
    const invoice = parseInvoice(text, goaeTable);
    expect(invoice.invoiceNumber).toBe('2026/04711');
    expect(invoice.invoiceDate).toBe('2026-06-27');
    expect(invoice.positions.map((p) => p.ziffer)).toEqual(['1', '3', '9999']);
    expect(invoice.positions[2]?.known).toBe(false);
    // A correct invoice raises neither of the two amount checks.
    expect(invoice.positions[0]?.isValid).toBe(true);
    expect(invoice.positions[1]?.flags.some((f) => f.code === 'amount_mismatch')).toBe(false);
    expect(invoice.printedTotal).toBe(invoice.totalAmount);
  });
});

// Multi-page documents (a scan-PDF or several photographed sheets) arrive as one
// concatenated text block, so the parser sees repeated page headers and any
// carry-forward line. Both are already handled — these lock that in.
describe('parseInvoice — multi-page documents', () => {
  const table = makeTable([entry('1'), entry('30')]);

  it('takes the header from its first occurrence when pages repeat it', () => {
    const text = [
      // Page 1
      'Praxis Dr. med. Test',
      'Rechnungsnummer: R-1',
      'Rechnungsdatum: 27.06.2026',
      '1    Beratung      2,3    10,72',
      // Page 2 — practices reprint the header on every sheet
      'Praxis Dr. med. Test',
      'Rechnungsnummer: R-1',
      'Rechnungsdatum: 27.06.2026',
      '30   Akupunktur    2,3    23,00',
    ].join('\n');

    const invoice = parseInvoice(text, table);
    expect(invoice.invoiceNumber).toBe('R-1');
    expect(invoice.invoiceDate).toBe('2026-06-27');
    // Two real positions — the repeated header contributes none.
    expect(invoice.positions.map((p) => p.ziffer)).toEqual(['1', '30']);
  });

  it('ignores a page carry-forward line instead of billing it as a position', () => {
    const text = [
      'Praxis Dr. med. Test',
      'Rechnungsdatum: 27.06.2026',
      '1    Beratung      2,3    10,72',
      // Carries the running total to the next sheet; no Ziffer, no factor.
      'Übertrag                    10,72',
      '30   Akupunktur    2,3    23,00',
      'Zwischensumme               33,72',
    ].join('\n');

    const invoice = parseInvoice(text, table);
    expect(invoice.positions.map((p) => p.ziffer)).toEqual(['1', '30']);
    expect(invoice.totalAmount).toBeCloseTo(33.72);
  });
});

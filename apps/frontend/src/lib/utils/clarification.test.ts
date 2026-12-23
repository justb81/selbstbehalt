// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { formatEur } from '@selbstbehalt/shared';
import { describe, expect, it } from 'vitest';

import {
  clarificationFindings,
  clarificationSubject,
  clarificationText,
  shouldClarifyFirst,
  zifferLabel,
  type ClarificationTextInput,
} from './clarification.js';

const EXCLUSION = 'Die Ziffern 5 und 6 sind nicht nebeneinander berechnungsfähig.';
const FACTOR = 'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOÄ).';

function flagged(
  goae_number: string,
  flag_reason: string | null,
  charged_amount = 10,
  goae_category: 'GOÄ' | 'GOZ' | 'GOT' | null = 'GOÄ',
) {
  return { goae_number, goae_category, charged_amount, is_valid: false, flag_reason };
}

function text(
  positions: Parameters<typeof clarificationFindings>[0],
  over: Partial<ClarificationTextInput> = {},
): string {
  return clarificationText({
    invoiceNumber: 'AR-4410',
    invoiceDate: '2026-12-09',
    findings: clarificationFindings(positions),
    paid: false,
    patientName: 'Thomas Berger',
    senderName: 'Thomas Berger',
    ...over,
  });
}

describe('clarificationFindings', () => {
  it('merges the reason a cross-position rule leaves on every position', () => {
    const findings = clarificationFindings([
      flagged('5', EXCLUSION, 10.72),
      flagged('6', `${FACTOR}\n${EXCLUSION}`, 20.4),
    ]);
    expect(findings).toEqual([
      { reason: EXCLUSION, ziffern: ['5', '6'], schedule: 'GOÄ', amount: 31.12 },
      { reason: FACTOR, ziffern: ['6'], schedule: 'GOÄ', amount: 20.4 },
    ]);
  });

  it('lists a Ziffer billed on several days once', () => {
    const [finding] = clarificationFindings([flagged('6', FACTOR), flagged('6', FACTOR)]);
    expect(finding).toMatchObject({ ziffern: ['6'], amount: 20 });
  });

  it('skips valid positions, positions without a reason and gaps in the scan', () => {
    expect(
      clarificationFindings([
        { ...flagged('1', FACTOR), is_valid: true },
        { ...flagged('1', FACTOR), is_valid: null },
        flagged('3', null),
        flagged('', 'Keine GOÄ-Ziffer erkannt (OCR) – bitte Position manuell prüfen.'),
      ]),
    ).toEqual([]);
  });
});

describe('shouldClarifyFirst', () => {
  const findings = clarificationFindings([flagged('6', FACTOR)]);

  it('holds back while there is something to ask or an answer is outstanding', () => {
    expect(shouldClarifyFirst({ clarification: 'keine_rückfrage' }, findings)).toBe(true);
    expect(shouldClarifyFirst({ clarification: 'in_klärung' }, [])).toBe(true);
  });

  it('lets go once answered or when nothing is flagged', () => {
    expect(shouldClarifyFirst({ clarification: 'keine_rückfrage' }, [])).toBe(false);
    expect(shouldClarifyFirst({ clarification: 'geklärt' }, findings)).toBe(false);
    expect(shouldClarifyFirst({ clarification: 'strittig' }, findings)).toBe(false);
  });
});

describe('zifferLabel', () => {
  it('names one, several or no Ziffern', () => {
    expect(zifferLabel([])).toBe('');
    expect(zifferLabel(['5'])).toBe('Ziffer 5');
    expect(zifferLabel(['5', '6', '8'])).toBe('Ziffern 5, 6 und 8');
  });
});

describe('clarificationText', () => {
  it('assembles the complete text with numbered questions', () => {
    expect(text([flagged('5', EXCLUSION), flagged('6', `${EXCLUSION}\n${FACTOR}`)])).toBe(
      `Sehr geehrte Damen und Herren,

ich habe Fragen zu Ihrer Rechnung AR-4410 vom 09.12.2026:

1. Die Ziffern 5 und 6 sind beide berechnet. Laut GOÄ sind sie nicht nebeneinander berechnungsfähig.

2. Bei Ziffer 6 steht Faktor 3,5. Ich finde dazu keine schriftliche Begründung (§ 12 Abs. 3 GOÄ).

Bitte schicken Sie mir eine korrigierte Rechnung oder eine kurze Erklärung. Bis dahin warte ich mit der Zahlung.

Mit freundlichen Grüßen
Thomas Berger`,
    );
  });

  it('does not number a single question and copes without invoice number', () => {
    const result = text([flagged('6', FACTOR)], { invoiceNumber: null });
    expect(result).toContain('ich habe eine Frage zu Ihrer Rechnung vom 09.12.2026:');
    expect(result).toContain('\n\nBei Ziffer 6 steht Faktor 3,5.');
  });

  it('names the invoice in the subject, with or without its number', () => {
    const invoiceDate = '2026-12-09';
    expect(clarificationSubject({ invoiceNumber: 'AR-4410', invoiceDate })).toBe(
      'Rückfrage zu Ihrer Rechnung AR-4410 vom 09.12.2026',
    );
    expect(clarificationSubject({ invoiceNumber: null, invoiceDate })).toBe(
      'Rückfrage zu Ihrer Rechnung vom 09.12.2026',
    );
  });

  it('does not claim to hold back a payment that was already made', () => {
    const result = text([flagged('6', FACTOR)], { paid: true });
    expect(result).toContain('Die Zahlung habe ich bereits veranlasst.');
    expect(result).not.toContain('warte ich mit der Zahlung');
  });

  it('names the patient only when someone else is writing', () => {
    expect(text([flagged('6', FACTOR)])).not.toContain('für Thomas Berger');
    expect(text([flagged('6', FACTOR)], { patientName: 'Emma Berger' })).toContain(
      'vom 09.12.2026 für Emma Berger:',
    );
  });

  it('signs with the patient when the sender is unknown, or leaves the name open', () => {
    expect(text([flagged('6', FACTOR)], { senderName: null })).toMatch(/Grüßen\nThomas Berger$/);
    expect(text([flagged('6', FACTOR)], { senderName: null, patientName: null })).toMatch(
      /Grüßen$/,
    );
  });

  it('cites the rule of the fee schedule, or none where there is none', () => {
    const goz = 'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOZ).';
    expect(text([flagged('2060', goz, 10, 'GOZ'), flagged('2080', goz, 10, 'GOZ')])).toContain(
      'Bei den Ziffern 2060 und 2080 steht Faktor 3,5. Ich finde dazu keine schriftliche Begründung (§ 10 Abs. 3 GOZ).',
    );
    expect(text([flagged('6', FACTOR, 10, null)])).toContain('schriftliche Begründung.');
  });

  it('shows the calculation behind a deviating amount', () => {
    const reason = `Betrag ${formatEur(18.41)} passt nicht zur Ziffer: ${formatEur(5.83)} × 2,3 ergeben ${formatEur(13.41)}.`;
    expect(text([flagged('5', reason)])).toContain(
      `Bei Ziffer 5 ist ein Betrag von ${formatEur(18.41)} berechnet. Ich komme auf ${formatEur(13.41)} (${formatEur(5.83)} × 2,3).`,
    );
  });

  it('asks which service an unknown Ziffer stands for', () => {
    expect(text([flagged('9999', 'Ziffer 9999 ist in der GOÄ-Tabelle nicht bekannt.')])).toContain(
      'Die Ziffer 9999 finde ich nicht in der GOÄ. Welche Leistung ist gemeint?',
    );
  });

  it('names the fee schedule generically when the position carries none', () => {
    expect(text([flagged('5', EXCLUSION, 10, null)])).toContain('Laut Gebührenordnung sind sie');
  });

  it('passes other reasons on, naming the Ziffer where the reason does not', () => {
    const frequency = 'Die Ziffer 9 ist höchstens 1× je Sitzung berechnungsfähig, abgerechnet 2×.';
    expect(text([flagged('9', frequency)])).toContain(`\n\n${frequency}\n\n`);
    expect(text([flagged('9', 'Unklar.')])).toContain('\n\nZiffer 9: Unklar.\n\n');
  });
});

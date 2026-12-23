// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { recogniseTransfer } from './transfer-recognition.js';

const IBAN = 'DE89370400440532013000';
const OTHER = 'DE02120300000000202051';

const ibanIn = (text: string) => recogniseTransfer(text).iban;
const payeeIn = (...lines: string[]) => recogniseTransfer(lines.join('\n')).payee_name;
const referenceIn = (...lines: string[]) =>
  recogniseTransfer([`IBAN ${IBAN}`, ...lines].join('\n')).payment_reference;

describe('IBAN', () => {
  it.each([
    ['printed in groups', 'IBAN: DE89 3704 0044 0532 0130 00 BIC: COBADEFFXXX'],
    ['without blanks', `Konto ${IBAN}`],
    ['glued to its label', `IBAN${IBAN}`],
    ['with blanks in the wrong place', 'IBAN DE 89 37 04 0044 05320130 00'],
    ['broken over two lines', 'IBAN DE89 3704 0044\n0532 0130 00'],
    ['with letters read for digits', 'IBAN DEB9 37O4 OO44 O532 Ol3O 00'],
  ])('is found %s', (_case, text) => {
    expect(ibanIn(text)).toBe(IBAN);
  });

  it('keeps the letters of a foreign one', () => {
    expect(ibanIn('IBAN NL91 ABNA 0417 1643 00')).toBe('NL91ABNA0417164300');
  });

  it.each([
    ['a VAT id', 'USt-IdNr. DE123456789 Steuernummer 12/345/67890'],
    ['the creditor id of a direct debit', 'Gläubiger-ID DE98ZZZ09999999999 1234567'],
    ['an invoice without bank details', 'Rechnung Nr. 4711 über 85,20 EUR'],
    ['the end of a word', `BUNDE89370400440532013000`],
    ['a text that breaks off', 'IBAN DE89 3704'],
  ])('is not made up from %s', (_case, text) => {
    expect(recogniseTransfer(text)).toEqual({
      iban: null,
      payee_name: null,
      payment_reference: null,
      misread: null,
    });
  });

  it('is offered for correction when a digit is wrong', () => {
    expect(recogniseTransfer('IBAN DE89 3704 0044 0532 0130 07')).toMatchObject({
      iban: null,
      misread: 'DE89370400440532013007',
    });
  });

  it('is the known one when it was misread almost like it', () => {
    const accounts = [
      { iban: OTHER, payee: 'Labor Nord' },
      { iban: IBAN, payee: 'Muster-Abrechnung GmbH' },
    ];
    expect(recogniseTransfer('IBAN DE89 3704 0044 0532 0130 07', accounts)).toMatchObject({
      iban: IBAN,
      payee_name: 'Muster-Abrechnung GmbH',
      misread: null,
    });
  });

  it('prefers a known account over another one printed there', () => {
    const text = `Kontoinhaber: Klinik am Park\nIBAN ${OTHER}\nIBAN ${IBAN}`;
    expect(recogniseTransfer(text)).toMatchObject({ iban: OTHER, payee_name: 'Klinik am Park' });
    expect(
      recogniseTransfer(text, [{ iban: IBAN, payee: 'Muster-Abrechnung GmbH' }]),
    ).toMatchObject({ iban: IBAN, payee_name: 'Muster-Abrechnung GmbH' });
  });
});

describe('payee', () => {
  it.each([
    ['Kontoinhaber: Klinik am Park', 'Klinik am Park'],
    ['Zahlungsempfänger Muster-Abrechnung GmbH, Musterstadt', 'Muster-Abrechnung GmbH'],
    ['Empfanger: Dr. Mara Beispiel Bank: Musterbank', 'Dr. Mara Beispiel'],
  ])('is what stands behind its label: %s', (line, payee) => {
    expect(payeeIn(line, `IBAN ${IBAN}`)).toBe(payee);
  });

  it('is read from the same line as the IBAN', () => {
    expect(payeeIn(`Kontoinhaber: Klinik am Park IBAN: ${IBAN}`)).toBe('Klinik am Park');
    expect(payeeIn(`Kontoinhaber: Klinik am Park ${IBAN}`)).toBe('Klinik am Park');
  });

  it('stands below its label on a payment slip', () => {
    expect(payeeIn('Begünstigter', 'Muster-Abrechnung GmbH', 'IBAN', IBAN)).toBe(
      'Muster-Abrechnung GmbH',
    );
  });

  it('is the company next to the IBAN, but not the bank', () => {
    expect(
      payeeIn(
        'Bitte überweisen Sie den Betrag an die Muster-Abrechnung für Ärzte GmbH',
        'Musterbank AG',
        `IBAN ${IBAN}`,
      ),
    ).toBe('Muster-Abrechnung für Ärzte GmbH');
    expect(payeeIn(`Bankverbindung: Muster Verrechnung & Service GmbH, ${IBAN}`)).toBe(
      'Muster Verrechnung & Service GmbH',
    );
  });

  it.each([
    [['Rechnungsempfänger: Anna Muster', `IBAN ${IBAN}`]],
    [['Musterbank eG', `IBAN ${IBAN}`]],
    [['eine GmbH', `IBAN ${IBAN}`]],
    [['Kontoinhaber:', `IBAN ${IBAN}`]],
    [['Muster-Abrechnung GmbH', '', '', '', '', '', `IBAN ${IBAN}`]],
  ])('stays open when nothing near the IBAN names it: %j', (lines) => {
    expect(payeeIn(...lines)).toBeNull();
  });
});

describe('reference', () => {
  it.each([
    ['Verwendungszweck: KP-7104', 'KP-7104'],
    ['Verwendungszweck: 99 1234 5678', '99 1234 5678'],
    ['Bitte als Verwendungszweck die Rechnungsnummer 4711/26 angeben.', '4711/26'],
    ['Verwendungszweck: Rechnung 4711 vom 18.12.2026', '4711'],
    ['Zahlungsreferenz 123-456.', '123-456'],
  ])('is the number in „%s"', (line, reference) => {
    expect(referenceIn(line)).toBe(reference);
  });

  it('stands below its label on a payment slip', () => {
    expect(referenceIn('Verwendungszweck', 'RE 4711 KD 22')).toBe('RE 4711 KD 22');
  });

  it.each([
    'Bitte geben Sie den Verwendungszweck an.',
    'Verwendungszweck: bitte immer angeben',
    'Verwendungszweck: 1',
  ])('stays open without a number: „%s"', (line) => {
    expect(referenceIn(line)).toBeNull();
  });
});

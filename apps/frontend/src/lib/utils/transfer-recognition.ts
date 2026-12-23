// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Where an invoice asks the money to go, read from its recognised text
// (docs/architecture.md §6.1). The check digits tell a misread IBAN from a right one, so
// only a right one is taken over; a misread one is offered for correction.

import { IBAN_LENGTHS, isValidIban } from '@selbstbehalt/shared';

import type { KnownAccount, TransferData } from './transfer.js';

export interface RecognisedTransfer extends TransferData {
  /** An IBAN with at least one wrong character, when no right one was found. */
  misread: string | null;
}

const NOTHING: RecognisedTransfer = {
  iban: null,
  payee_name: null,
  payment_reference: null,
  misread: null,
};

/** Letters OCR reads for a digit. */
const READ_AS: Readonly<Record<string, string>> = {
  O: '0',
  Q: '0',
  D: '0',
  I: '1',
  L: '1',
  '|': '1',
  Z: '2',
  S: '5',
  G: '6',
  B: '8',
};
const toDigit = (character: string) => READ_AS[character] ?? character;

/** Countries whose IBAN has digits only after the country code. */
const DIGITS_ONLY = new Set(['AT', 'DE']);

/** A known IBAN read with no more wrong characters than this is still meant. */
const MAX_MISREAD = 2;

/** How many lines around the IBAN belong to the same block of bank details. */
const BLOCK_LINES = 4;

/** The IBAN starting at `start`, right or misread; `null` when it is something else. */
function readIban(text: string, start: number): string | null {
  const country = text.slice(start, start + 2);
  const length = IBAN_LENGTHS[country]!;
  let rest = '';
  for (let i = start + 2; rest.length < length - 2; i += 1) {
    const character = text[i];
    if (character === undefined) return null;
    if (/[\s.:\-–]/.test(character)) continue;
    if (!/[A-Z0-9|]/i.test(character)) return null;
    rest += character.toUpperCase();
  }
  // The Gläubiger-ID of a direct debit starts like an IBAN and has ZZZ in this place.
  if (rest.slice(2, 5) === 'ZZZ') return null;
  const digits = DIGITS_ONLY.has(country) ? rest.length : 2;
  const iban = country + [...rest.slice(0, digits)].map(toDigit).join('') + rest.slice(digits);
  return /^[A-Z]{2}\d{2}/.test(iban) && !/\D/.test(iban.slice(2, 2 + digits)) ? iban : null;
}

interface Found {
  iban: string;
  /** Index of its line in the text. */
  line: number;
}

function findIbans(text: string): Found[] {
  const found: Found[] = [];
  for (const { index } of text.matchAll(/(?=[A-Z]{2})/g)) {
    if (IBAN_LENGTHS[text.slice(index, index + 2)] === undefined) continue;
    const before = text.slice(0, index);
    if (/[\p{L}\d]$/u.test(before) && !/IBAN$/i.test(before)) continue;
    const iban = readIban(text, index);
    if (iban) found.push({ iban, line: before.split('\n').length - 1 });
  }
  return found;
}

const wrongCharacters = (a: string, b: string): number =>
  a.length === b.length ? [...a].filter((character, i) => character !== b[i]).length : Infinity;

/** The known account a misread IBAN means. */
const meantAccount = (misread: string, accounts: readonly KnownAccount[]) =>
  accounts.find(({ iban }) => wrongCharacters(iban, misread) <= MAX_MISREAD);

const PAYEE_LABEL_RE =
  /(?:^|[\s(])(?:Konto-?inhaber(?:in)?|(?:Zahlungs)?empf[äa]nger(?:in)?|Beg[üu]nstigte[rn]?)(?![\p{L}])[\s:.]*(.*)$/iu;
/** What follows a name on the same line without belonging to it. */
const AFTER_PAYEE_RE =
  /\s*(?:[,;|]|\b(?:IBAN|BIC|SWIFT|Bank|Konto|Kto|BLZ|Betrag)\b|[A-Z]{2}\d{2}\s?\d).*$/iu;
const LEGAL_FORM_RE = /^(?:GmbH|mbH|AG|KG|eG|GbR|UG|e\.V\.)[,.;:]?$/;
const BANK_RE = /bank|sparkasse|kreditinstitut/i;

function cleanPayee(text: string): string | null {
  const name = text
    .replace(AFTER_PAYEE_RE, '')
    .replace(/[\s:.–-]+$/, '')
    .trim();
  return (name.match(/\p{L}/gu)?.length ?? 0) >= 3 && name.length <= 70 ? name : null;
}

/** The name in front of a legal form, back to the first word that is no part of a name. */
function companyIn(line: string): string | null {
  const words = line.split(/\s+/);
  const end = words.findIndex((word) => LEGAL_FORM_RE.test(word));
  if (end < 1) return null;
  let start = end;
  while (
    start > 0 &&
    /^(?:[\p{Lu}\d&]|für$|und$)/u.test(words[start - 1]!) &&
    !/[:;,|·]$/.test(words[start - 1]!)
  ) {
    start -= 1;
  }
  while (/^(?:&|für|und)$/.test(words[start]!)) start += 1;
  const name = words
    .slice(start, end + 1)
    .join(' ')
    .replace(/[,;:]$/, '');
  return start === end || BANK_RE.test(name) || name.length > 70 ? null : name;
}

/** The account holder named around the IBAN. */
function findPayee(lines: string[], ibanLine: number): string | null {
  const first = Math.max(0, ibanLine - BLOCK_LINES);
  const block = lines.slice(first, ibanLine + BLOCK_LINES + 1);
  for (const [i, line] of block.entries()) {
    const labelled = PAYEE_LABEL_RE.exec(line);
    // On a payment slip the value stands below its label.
    const name = labelled && (cleanPayee(labelled[1]!) ?? cleanPayee(block[i + 1] ?? ''));
    if (name) return name;
  }
  // Nearest line first: further away it is the letterhead of someone else.
  const byDistance = block
    .map((line, i) => ({ line, distance: Math.abs(first + i - ibanLine) }))
    .sort((a, b) => a.distance - b.distance);
  for (const { line } of byDistance) {
    const name = companyIn(line);
    if (name) return name;
  }
  return null;
}

const REFERENCE_LABEL_RE =
  /(?:Verwendungszweck|[Üu]berweisungszweck|Zahlungsreferenz|Kassenzeichen)(?!\p{L})(.*)$/iu;

/** The number in a text like „die Rechnungsnummer KP 7104 an". */
function numberIn(text: string): string | null {
  const words = text.split(/[\s:]+/).filter(Boolean);
  // Words in lower case are the sentence around it.
  const isPart = (word: string) => !/\p{Ll}/u.test(word) && /[\p{L}\d]/u.test(word);
  const start = words.findIndex(isPart);
  if (start < 0) return null;
  const length = words.slice(start).findIndex((word) => !isPart(word));
  const number = words
    .slice(start, length < 0 ? undefined : start + length)
    .join(' ')
    .replace(/[,.;]+$/, '');
  return /\d/.test(number) && number.length >= 3 && number.length <= 140 ? number : null;
}

function findReference(lines: string[]): string | null {
  for (const [i, line] of lines.entries()) {
    const labelled = REFERENCE_LABEL_RE.exec(line);
    const number = labelled && (numberIn(labelled[1]!) ?? numberIn(lines[i + 1] ?? ''));
    if (number) return number;
  }
  return null;
}

/**
 * What the text says about the transfer. An account known from an earlier invoice wins over
 * the others printed there and brings its holder along, whom the user may have corrected.
 */
export function recogniseTransfer(
  text: string,
  accounts: readonly KnownAccount[] = [],
): RecognisedTransfer {
  const found = findIbans(text);
  const valid = found.filter(({ iban }) => isValidIban(iban));
  const accountOf = ({ iban }: Found) => accounts.find((account) => account.iban === iban);
  const right = valid.find(accountOf) ?? valid[0];
  const read = right ?? found[0];
  if (!read) return NOTHING;

  const account = right ? accountOf(right) : meantAccount(read.iban, accounts);
  const iban = account?.iban ?? right?.iban ?? null;
  const lines = text.split('\n');
  return {
    iban,
    payee_name: account?.payee ?? findPayee(lines, read.line),
    payment_reference: findReference(lines),
    misread: iban ? null : read.iban,
  };
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Who an invoice is for, read from its recognised text (docs/architecture.md §6.1).
//
// The addressee is often not the patient: a child's invoice goes to a parent. So only a
// birth date or a name marked as the patient settles it. A name found anywhere else is a
// question to the user, never a silent answer, because the person decides which
// Selbstbehalt and which BRE the invoice counts towards.

import { insuredPersonLabel } from '@selbstbehalt/shared';
import type { InsuredOption } from '#lib/api/invoice-form-data.js';

/** A selectable person; the form may hold options without the person's data. */
export type PersonOption = Pick<InsuredOption, 'id' | 'label'> &
  Partial<Pick<InsuredOption, 'insuredPerson' | 'birthDate'>>;

/** What the form does with the person field while the user has not chosen anyone. */
export type PersonSuggestion =
  /** Preselected: named as the patient, or the only person there is (`recognised: false`). */
  | { kind: 'preselect'; optionId: string; recognised: boolean }
  /** Found only as an addressee: has to be confirmed. */
  | { kind: 'confirm'; optionId: string; name: string }
  /** Nobody is preselected; `hint` says why, `null` as long as nothing was scanned. */
  | { kind: 'choose'; hint: string | null };

interface Candidate {
  personId: string;
  name: string;
  /** Normalised parts of the name without titles, given name first. */
  tokens: string[];
  birthDate: RegExp | null;
}

const TITLES = new Set(['dr', 'prof', 'med', 'dent', 'vet', 'dipl', 'ing', 'herr', 'frau']);

/** What introduces the patient; „Patienten-Nr." introduces a number instead. */
const PATIENT_RE =
  /\b(?:patient(?:in|en)?\b(?![-\s.]*(?:nr|nummer|id|kennung)\b)|behandelte[rn]?\s+person|behandlung\s+(?:von|ihre[rs])|behandelt\s+wurde)\b/i;
/** Column headings after the marker mean that the values stand on the next line. */
const HEADING_RE = /geburt|datum|nr\b|nummer|name|rechnung/i;
/** „geb." and „Geburtsdatum", but not „Gebühr". */
const BIRTH_LABEL_RE = /\bgeb(?:oren)?(?!\p{L})|geburt/iu;

/** A birth date outweighs any name: names repeat within a family. */
const BIRTH_DATE_SCORE = 100;

/** Lower case letters only, umlauts and their spelled-out form folded into one. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([aou])e/g, '$1')
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** Matches one date as printed (`24.08.2013`, `24.8.13`), also with spaces OCR put into it. */
function birthDatePattern(iso: string): RegExp {
  const [year = '', month = '', day = ''] = iso.split('-');
  const spaced = (digits: string) => [...digits].join(String.raw`\s?`);
  const short = (digits: string) =>
    digits.startsWith('0') ? String.raw`(?:0\s?)?${digits[1]}` : spaced(digits);
  const separator = String.raw`\s?[.,/-]\s?`;
  const fullYear = String.raw`(?:${spaced(year.slice(0, 2))}\s?)?${spaced(year.slice(2))}`;
  return new RegExp(
    String.raw`(?:^|\D)${[short(day), short(month), fullYear].join(separator)}(?!\d)`,
  );
}

/** One character replaced, missing or added; short words differ too easily for that. */
function isMisread(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  return (
    a.slice(start + (a.length >= b.length ? 1 : 0)) ===
    b.slice(start + (b.length >= a.length ? 1 : 0))
  );
}

/**
 * How well a line names the person: the number of name parts found, given name and
 * surname at least. Middle names may be missing. One of the two may be misread (1).
 */
function nameScore({ tokens }: Candidate, words: string[]): number {
  const required = [...new Set([tokens.at(0), tokens.at(-1)])].filter((t) => t !== undefined);
  const missing = required.filter((token) => !words.includes(token));
  if (missing.length === 0) return tokens.filter((token) => words.includes(token)).length;
  const [misread] = missing;
  return missing.length < required.length &&
    misread !== undefined &&
    words.some((word) => isMisread(word, misread))
    ? 1
    : 0;
}

/** Everyone who shares the highest score above zero. */
function best(candidates: Candidate[], scoreOf: (candidate: Candidate) => number): Candidate[] {
  const scored = candidates.map((candidate) => ({ candidate, score: scoreOf(candidate) }));
  const top = Math.max(0, ...scored.map(({ score }) => score));
  return top === 0 ? [] : scored.filter(({ score }) => score === top).map((s) => s.candidate);
}

/** Who the text names, and whether as the patient or only somewhere. */
function findPersons(
  text: string,
  candidates: Candidate[],
): { found: Candidate[]; asPatient: boolean } {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const collect = (perLine: (line: string, index: number) => Candidate[]) => [
    ...new Set(lines.flatMap(perLine)),
  ];
  const named = (line: string) => {
    const words = tokenize(line);
    return best(candidates, (c) => nameScore(c, words));
  };
  const identified = (line: string) => {
    const words = tokenize(line);
    return best(
      candidates,
      (c) => nameScore(c, words) + (c.birthDate?.test(line) ? BIRTH_DATE_SCORE : 0),
    );
  };

  const patients = collect((line, index) => {
    const marker = PATIENT_RE.exec(line);
    if (!marker) return [];
    const value = line.slice(marker.index + marker[0].length);
    const inLine = identified(value);
    if (inLine.length > 0) return inLine;
    const isHeading = !/\d/.test(value) && (!/\p{L}{2}/u.test(value) || HEADING_RE.test(value));
    return isHeading ? identified(lines[index + 1] ?? '') : [];
  });
  if (patients.length > 0) return { found: patients, asPatient: true };

  // A date alone may be a treatment: a newborn is treated on the day of its birth.
  const born = collect((line, index) => {
    const labelled =
      line.includes('*') ||
      BIRTH_LABEL_RE.test(line) ||
      BIRTH_LABEL_RE.test(lines[index - 1] ?? '');
    const words = tokenize(line);
    return best(candidates, (c) => {
      const name = nameScore(c, words);
      return c.birthDate?.test(line) && (labelled || name > 0) ? BIRTH_DATE_SCORE + name : 0;
    });
  });
  if (born.length > 0) return { found: born, asPatient: true };

  return { found: collect(named), asPatient: false };
}

/** The persons behind the options, each once, as far as they can be recognised. */
function candidatesOf(options: readonly PersonOption[]): Candidate[] {
  const candidates = new Map<string, Candidate>();
  for (const { insuredPerson, birthDate } of options) {
    if (!insuredPerson?.person_name) continue;
    candidates.set(insuredPerson.person_id, {
      personId: insuredPerson.person_id,
      name: insuredPersonLabel(insuredPerson),
      tokens: tokenize(insuredPerson.person_name).filter((token) => !TITLES.has(token)),
      birthDate: birthDate ? birthDatePattern(birthDate) : null,
    });
  }
  return [...candidates.values()];
}

/** What to do with the person field, given the scanned text (`null` before a scan). */
export function suggestPerson(
  options: readonly PersonOption[],
  ocrText: string | null,
): PersonSuggestion {
  const [first] = options;
  if (first && options.length === 1) {
    return { kind: 'preselect', optionId: first.id, recognised: false };
  }
  if (ocrText === null) return { kind: 'choose', hint: null };

  const { found, asPatient } = findPersons(ocrText, candidatesOf(options));
  const [person] = found;
  if (!person) {
    return {
      kind: 'choose',
      hint: 'Auf der Rechnung wurde keine der angelegten Personen erkannt. Bitte auswählen.',
    };
  }
  if (found.length > 1) {
    const names = found.map(({ name }) => name).join(', ');
    return { kind: 'choose', hint: `Mehrere Personen erkannt: ${names}. Bitte auswählen.` };
  }

  const covers = options.filter((option) => option.insuredPerson?.person_id === person.personId);
  const [cover] = covers;
  if (!cover || covers.length > 1) {
    return {
      kind: 'choose',
      hint: `${person.name} hat mehrere Verträge. Bitte den passenden auswählen.`,
    };
  }
  return asPatient
    ? { kind: 'preselect', optionId: cover.id, recognised: true }
    : { kind: 'confirm', optionId: cover.id, name: person.name };
}

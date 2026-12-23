// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// When two printed names mean the same practice (docs/architecture.md §5.5). The server
// links an invoice only to the very same name; everything looser is a question to the
// user, because two doctors may well be called almost alike.

/** Lower case without accents; umlauts and their spelled-out form fold into one. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([aou])e/g, '$1');
}

/** What makes two spellings the same name: letters and digits, the rest is typography. */
export function providerNameKey(name: string): string {
  return foldText(name)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(' ');
}

/** Number of characters to replace, add or drop to get from one text to the other. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** At most one wrong character in six, so that very short words have to match. */
const isCloseTo = (a: string, b: string): boolean =>
  editDistance(a, b) <= Math.floor(Math.max(a.length, b.length) / 6);

/** Whether one name is the other one with a few characters misread or mistyped. */
export function isMisspelledProvider(a: string, b: string): boolean {
  const [keyA, keyB] = [providerNameKey(a), providerNameKey(b)];
  return keyA !== '' && keyB !== '' && isCloseTo(keyA, keyB);
}

/** Words that nearly every practice carries and that therefore tell none apart. */
const COMMON_WORDS = new Set(
  (
    'dr med dent vet prof priv doz dipl herr frau praxis arztpraxis gemeinschaftspraxis ' +
    'facharzt fachärztin fur und am an im in der die das den dem des von vom zu zum zur ' +
    'gmbh ag kg gbr mvz'
  )
    .split(' ')
    .map(foldText),
);

const tellingWords = (name: string): string[] =>
  providerNameKey(name)
    .split(' ')
    .filter((word) => word !== '' && !COMMON_WORDS.has(word));

/**
 * Whether two names may mean the same practice: misspelled, or one says everything the
 * other one does and more („Dr. med. Seidel" and „Hausarztpraxis Dr. Seidel").
 */
export function isSimilarProvider(a: string, b: string): boolean {
  if (isMisspelledProvider(a, b)) return true;
  const [shorter, longer] = [tellingWords(a), tellingWords(b)].sort(
    (x, y) => x.length - y.length,
  ) as [string[], string[]];
  return (
    shorter.length > 0 && shorter.every((word) => longer.some((other) => isCloseTo(word, other)))
  );
}

/** A doctor in person: starts with a title and is no company. */
const isDoctor = (key: string): boolean =>
  /^(?:dr|prof|priv|dipl) /.test(key) && !/ (?:gmbh|mbh|ag|kg|ohg|eg|ug)(?: |$)/.test(key);

/**
 * Whether the holder of an account is the practice itself: its name in another form, or the
 * doctor in person. Anyone else collects the money for the practice — a billing service.
 */
export const isPracticeItself = (payee: string, practice: string): boolean =>
  isDoctor(providerNameKey(payee)) || isSimilarProvider(payee, practice);

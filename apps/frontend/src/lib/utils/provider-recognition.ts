// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which practice an invoice is from, by the name that was read or typed
// (docs/architecture.md §6.1). Only the exact name or a learned spelling settles it, the
// same rule the server links by (§5.5). Whatever merely looks alike is a question.

import {
  isMisspelledProvider,
  isSimilarProvider,
  providerNameKey,
  type Provider,
} from '@selbstbehalt/shared';

/** More than this many buttons are no quick choice any more. */
const MAX_CANDIDATES = 3;

/** A shorter name („Praxis") would be found on every second invoice. */
const MIN_KEY_IN_TEXT = 8;

const mostUsedFirst = (a: Provider, b: Provider) => b.invoice_count - a.invoice_count;

/** The practice of this name, however it is typed; its other spellings do not count. */
export function findByName(providers: readonly Provider[], name: string): Provider | null {
  const key = providerNameKey(name);
  return providers.find((provider) => providerNameKey(provider.name) === key) ?? null;
}

/** The practice the server links this name to; `null` if it would create one. */
export function findProvider(providers: readonly Provider[], name: string): Provider | null {
  const key = providerNameKey(name);
  if (key === '') return null;
  return (
    findByName(providers, name) ??
    providers.find(({ aliases }) => aliases.some((alias) => providerNameKey(alias) === key)) ??
    null
  );
}

/** What the scan says about the practice. */
export type ProviderSuggestion =
  | { kind: 'known'; provider: Provider }
  /** `similar`: read almost like this. `named`: something else was read, but the text names it. */
  | { kind: 'ask'; candidates: Provider[]; reason: 'similar' | 'named' };

/** The practices that may be meant by a name, misread ones first. */
function similarTo(providers: readonly Provider[], name: string): Provider[] {
  const misspelled = ({ name: own, aliases }: Provider) =>
    [own, ...aliases].some((spelling) => isMisspelledProvider(spelling, name));
  return providers
    .filter((provider) => misspelled(provider) || isSimilarProvider(provider.name, name))
    .sort((a, b) => Number(misspelled(b)) - Number(misspelled(a)) || mostUsedFirst(a, b));
}

/** The practices whose full name stands somewhere in the text. */
function namedIn(providers: readonly Provider[], text: string): Provider[] {
  const lines = text.split(/\r?\n/).map((line) => ` ${providerNameKey(line)} `);
  return providers
    .filter(({ name }) => {
      const key = providerNameKey(name);
      return key.length >= MIN_KEY_IN_TEXT && lines.some((line) => line.includes(` ${key} `));
    })
    .sort(mostUsedFirst);
}

/** What to do with the name a scan read; `null` leaves it as it is, a new practice. */
export function suggestProvider(
  providers: readonly Provider[],
  readName: string | null,
  ocrText: string,
): ProviderSuggestion | null {
  const known = readName === null ? null : findProvider(providers, readName);
  if (known) return { kind: 'known', provider: known };
  const similar = readName === null ? [] : similarTo(providers, readName);
  if (similar.length > 0) {
    return { kind: 'ask', candidates: similar.slice(0, MAX_CANDIDATES), reason: 'similar' };
  }
  const named = namedIn(providers, ocrText).slice(0, MAX_CANDIDATES);
  return named.length > 0 ? { kind: 'ask', candidates: named, reason: 'named' } : null;
}

/** Known practices to pick from while a name is being typed. */
export function completeProvider(providers: readonly Provider[], typed: string): Provider[] {
  const key = providerNameKey(typed);
  if (key.length < 2) return [];
  const startsWord = (provider: Provider) =>
    ` ${providerNameKey(provider.name)}`.includes(` ${key}`);
  const matching = providers.filter(startsWord).sort(mostUsedFirst);
  return [...new Set([...matching, ...similarTo(providers, typed)])].slice(0, MAX_CANDIDATES);
}

/** What saving a name does to the practices, so that the form can say it beforehand. */
export type ProviderNote =
  | { kind: 'known'; provider: Provider }
  | { kind: 'new' }
  /**
   * The invoice has a practice and gets a name nobody has. With `others` on the same
   * practice it is open whether all of them change; `likely` is the better guess.
   */
  | { kind: 'rename'; provider: Provider; others: number; likely: boolean };

/** `null` while there is no name, or the name still is the one of the `current` practice. */
export function noteOnProvider(
  providers: readonly Provider[],
  name: string,
  current: Provider | null,
): ProviderNote | null {
  const key = providerNameKey(name);
  if (key === '' || (current && providerNameKey(current.name) === key)) return null;
  const known = findProvider(providers, name);
  if (known) return { kind: 'known', provider: known };
  if (!current) return { kind: 'new' };
  return {
    kind: 'rename',
    provider: current,
    others: Math.max(0, current.invoice_count - 1),
    likely: isSimilarProvider(current.name, name),
  };
}

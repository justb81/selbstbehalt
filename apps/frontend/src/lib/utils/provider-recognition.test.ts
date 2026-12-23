// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { provider } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  completeProvider,
  findProvider,
  noteOnProvider,
  suggestProvider,
} from './provider-recognition.js';

const PARK = provider({
  id: 'park',
  name: 'Klinik am Park',
  aliases: ['Klinikum Parkallee'],
  invoice_count: 2,
});
const SEIDEL = provider({ id: 'seidel', name: 'Hausarztpraxis Dr. Seidel', invoice_count: 5 });
const PHYSIO = provider({ id: 'physio', name: 'Physiotherapie Weber', invoice_count: 1 });
const DENTIST = provider({ id: 'dentist', name: 'Zahnarztpraxis Dr. Weber', invoice_count: 3 });
const ALL = [PARK, SEIDEL, PHYSIO, DENTIST];

describe('findProvider', () => {
  it.each([
    ['klinik am PARK', PARK],
    ['Klinikum Parkallee', PARK],
    ['Kllnik am Pork', null],
    ['', null],
  ])('%j', (name, expected) => {
    expect(findProvider(ALL, name)).toBe(expected);
  });

  it('prefers the name to a spelling of another practice', () => {
    const other = provider({ id: 'other', name: 'Klinikum Parkallee' });
    expect(findProvider([PARK, other], 'Klinikum Parkallee')).toBe(other);
  });
});

describe('suggestProvider', () => {
  it('takes a known name without asking', () => {
    expect(suggestProvider(ALL, 'KLINIK AM PARK', '')).toEqual({ kind: 'known', provider: PARK });
  });

  it.each([
    ['Kllnik am Pork', [PARK]],
    // Almost the spelling it learned before.
    ['Klinikum Parkal1ee', [PARK]],
    ['Dr. med. Seidel', [SEIDEL]],
    ['Dr. Weber', [DENTIST, PHYSIO]],
  ])('asks about %j', (readName, candidates) => {
    expect(suggestProvider(ALL, readName, '')).toEqual({
      kind: 'ask',
      candidates,
      reason: 'similar',
    });
  });

  it('puts the misread name before one that merely shares a word', () => {
    const berg = provider({ id: 'berg', name: 'Praxis Weberling', invoice_count: 1 });
    const often = provider({ id: 'often', name: 'Weberlinq Zentrum', invoice_count: 9 });
    expect(suggestProvider([often, berg], 'Praxis Weberlinq', '')).toMatchObject({
      candidates: [berg, often],
    });
  });

  it('asks when the letterhead names someone else but the text names a practice', () => {
    const text = 'Muster-Abrechnung GmbH\nLeistungen der Klinik am Park vom 18.12.2026';
    const expected = { kind: 'ask', candidates: [PARK], reason: 'named' };
    expect(suggestProvider(ALL, 'Muster-Abrechnung GmbH', text)).toEqual(expected);
    expect(suggestProvider(ALL, null, text)).toEqual(expected);
  });

  it('does not search the text for a name that says next to nothing', () => {
    const vague = provider({ name: 'Praxis' });
    expect(suggestProvider([vague], 'Dr. Lindner', 'Die Praxis dankt')).toBeNull();
  });

  it('leaves a new name alone', () => {
    expect(suggestProvider(ALL, 'Augenzentrum am Ring', 'Augenzentrum am Ring')).toBeNull();
    expect(suggestProvider([], null, '')).toBeNull();
  });
});

describe('completeProvider', () => {
  it.each([
    ['kli', [PARK]],
    ['web', [DENTIST, PHYSIO]],
    ['Dr. med. Seidel', [SEIDEL]],
    ['ark', []],
    ['k', []],
  ])('offers for %j', (typed, expected) => {
    expect(completeProvider(ALL, typed)).toEqual(expected);
  });
});

describe('noteOnProvider', () => {
  it('has nothing to say about an empty or unchanged name', () => {
    expect(noteOnProvider(ALL, ' ', null)).toBeNull();
    expect(noteOnProvider(ALL, 'klinik am park', PARK)).toBeNull();
  });

  it('tells a known practice from a new one', () => {
    expect(noteOnProvider(ALL, 'Klinik am Park', null)).toEqual({ kind: 'known', provider: PARK });
    expect(noteOnProvider(ALL, 'Klinik am Park', SEIDEL)).toEqual({
      kind: 'known',
      provider: PARK,
    });
    expect(noteOnProvider(ALL, 'Augenzentrum', null)).toEqual({ kind: 'new' });
  });

  it('tells a corrected name from another practice', () => {
    expect(noteOnProvider(ALL, 'Klinik im Park', PARK)).toEqual({
      kind: 'rename',
      provider: PARK,
      others: 1,
      likely: true,
    });
    expect(noteOnProvider(ALL, 'Dr. Lindner', PHYSIO)).toEqual({
      kind: 'rename',
      provider: PHYSIO,
      others: 0,
      likely: false,
    });
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import {
  isMisspelledProvider,
  isPracticeItself,
  isSimilarProvider,
  providerNameKey,
} from './provider-name.js';

describe('providerNameKey', () => {
  it.each([
    ['Dr. med. Müller', 'dr med muller'],
    ['DR.MED. MUELLER ', 'dr med muller'],
    ['Praxis Groß & Söhne, Haus 3', 'praxis gross sohne haus 3'],
    ['  –  ', ''],
  ])('reduces %j to letters and digits', (name, key) => {
    expect(providerNameKey(name)).toBe(key);
  });
});

describe('isMisspelledProvider', () => {
  it.each([
    ['Klinik am Park', 'Kllnik am Pork'],
    ['Klinik am Park', 'Klinik amPark'],
    ['Augenzentrum am Ring', 'Augenzentrurn am Ring'],
    ['Dr. Müller', 'Dr. Mueller'],
  ])('recognises %j and %j as one name', (a, b) => {
    expect(isMisspelledProvider(a, b)).toBe(true);
  });

  it.each([
    ['Klinik am Park', 'Klinik am Ring'],
    ['Dr. Seidel', 'Hausarztpraxis Dr. Seidel'],
    ['Muster-Abrechnung GmbH', 'Klinik am Park'],
    ['', ''],
  ])('keeps %j and %j apart', (a, b) => {
    expect(isMisspelledProvider(a, b)).toBe(false);
  });
});

describe('isSimilarProvider', () => {
  it.each([
    ['Klinik am Park', 'Kllnik am Pork'],
    ['Dr. med. Seidel', 'Hausarztpraxis Dr. Seidel'],
    ['Hausarztpraxis Dr. Seidel', 'Dr. med. Seidel'],
    ['Praxis Dr. Lindner', 'Hautarztpraxis Dr. med. Anna Lindnor'],
  ])('asks about %j and %j', (a, b) => {
    expect(isSimilarProvider(a, b)).toBe(true);
  });

  it.each([
    ['Zahnarztpraxis am Markt', 'Apotheke am Markt'],
    ['Zahnarztpraxis Dr. Weber', 'Kinderarztpraxis Dr. Weber'],
    // Nothing in the first name tells one practice from another.
    ['Praxis Dr. med.', 'Praxis Dr. med. Anna Lindner'],
  ])('keeps %j and %j apart', (a, b) => {
    expect(isSimilarProvider(a, b)).toBe(false);
  });
});

describe('isPracticeItself', () => {
  it.each([
    ['Klinik am Park gGmbH', 'Klinik am Park'],
    ['Dr. med. Anna Lindner', 'Hautarztpraxis Dr. Lindner'],
    // Nothing in common, but a doctor is nobody who bills for others.
    ['Dr. med. Anna Lindner', 'Hautzentrum am Ring'],
  ])('takes %j for %j', (payee, practice) => {
    expect(isPracticeItself(payee, practice)).toBe(true);
  });

  it.each([
    ['Muster-Abrechnung GmbH', 'Klinik am Park'],
    ['Dr. Beispiel Rechenzentrum GmbH', 'Zahnarztpraxis am Markt'],
    ['Verrechnungsstelle Nord', 'Praxis Dr. Seidel'],
  ])('tells %j from %j', (payee, practice) => {
    expect(isPracticeItself(payee, practice)).toBe(false);
  });
});

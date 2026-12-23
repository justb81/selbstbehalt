// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { insuredPersonLabel, personLabel } from './insured-person-label.js';

describe('insuredPersonLabel', () => {
  it('names the person', () => {
    expect(insuredPersonLabel({ person_name: 'Anna Muster', kvnr: 'A1' })).toBe('Anna Muster');
  });

  it('falls back to the KVNR, then the generic term', () => {
    expect(insuredPersonLabel({ kvnr: 'A1' })).toBe('A1');
    expect(insuredPersonLabel({ person_name: null, kvnr: null })).toBe('Versicherte Person');
    expect(insuredPersonLabel({})).toBe('Versicherte Person');
  });

  it('treats blank strings as absent', () => {
    expect(insuredPersonLabel({ person_name: '  ', kvnr: 'A1' })).toBe('A1');
    expect(insuredPersonLabel({ person_name: '', kvnr: ' ' })).toBe('Versicherte Person');
  });

  it('trims the name it returns', () => {
    expect(insuredPersonLabel({ person_name: ' Anna Muster ' })).toBe('Anna Muster');
  });
});

describe('personLabel', () => {
  const person = { name: 'Erika Muster', birth_date: '1980-03-07' };

  it('is the plain name by default', () => {
    expect(personLabel(person)).toBe('Erika Muster');
  });

  it('appends the birth date on request', () => {
    expect(personLabel(person, { withBirthDate: true })).toBe('Erika Muster (geb. 07.03.1980)');
  });

  it('stays the name when no birth date is stored', () => {
    expect(personLabel({ name: 'Erika Muster' }, { withBirthDate: true })).toBe('Erika Muster');
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { InsuredPerson } from '@selbstbehalt/shared';
import { describe, expect, it } from 'vitest';

import { suggestPerson, type PersonOption } from './person-recognition';

function option(
  id: string,
  name: string,
  birthDate: string | null = null,
  personId = `p-${id}`,
): PersonOption {
  return {
    id,
    label: `${name} · Musterkranken AG`,
    insuredPerson: { id, person_id: personId, person_name: name } as InsuredPerson,
    birthDate,
  };
}

const THOMAS = option('thomas', 'Thomas Berger', '1980-02-01');
const MIA = option('mia', 'Mia Berger', '2013-08-24');
const FAMILY = [option('anna', 'Dr. Anna Berger', '1982-11-05'), THOMAS, MIA];

const recognised = (optionId: string) => ({ kind: 'preselect', optionId, recognised: true });
const lines = (...text: string[]) => text.join('\n');

describe('suggestPerson — before a scan', () => {
  it('leaves the choice open', () => {
    expect(suggestPerson(FAMILY, null)).toEqual({ kind: 'choose', hint: null });
    expect(suggestPerson([], null)).toEqual({ kind: 'choose', hint: null });
  });

  it('takes the only person there is', () => {
    const only = { kind: 'preselect', optionId: 'mia', recognised: false };
    expect(suggestPerson([MIA], null)).toEqual(only);
    expect(suggestPerson([MIA], 'Patient: Erika Musterfrau')).toEqual(only);
  });
});

describe('suggestPerson — named as the patient', () => {
  it.each([
    ['full line', 'Behandelte Person: Mia Sophie Berger *24.08.2013'],
    ['spaces in the date, surname misread', 'Behandelte Person: Mia Sophie Bergcr *24.08.201 3'],
    ['name only', 'Patientin: Berger, Mia'],
    ['birth date only', 'Patient geb. 24.8.13'],
    ['sentence', 'Für die Behandlung von Mia Berger erlaube ich mir zu berechnen:'],
    ['value on the next line', 'Patient:\nMia Berger'],
    ['table heading', 'Patient   Geburtsdatum   Rechnungsnummer\nMia Berger   24.08.2013   4711'],
  ])('beats the addressee: %s', (_, text) => {
    expect(suggestPerson(FAMILY, lines('Herrn', 'Thomas Berger', 'Musterweg 1', text))).toEqual(
      recognised('mia'),
    );
  });

  it('reads the patient next to the address on the same line', () => {
    expect(suggestPerson(FAMILY, 'Thomas Berger     Patient: Mia Berger')).toEqual(
      recognised('mia'),
    );
  });

  it('does not take a patient number for the patient', () => {
    expect(suggestPerson(FAMILY, 'Patienten-Nr.: 4711\nThomas Berger')).toMatchObject({
      kind: 'confirm',
      optionId: 'thomas',
    });
  });

  it('does not look at the next line when a stranger is named', () => {
    expect(
      suggestPerson(FAMILY, 'Patient: Erika Musterfrau, Geburtsdatum 01.01.1950\nThomas Berger'),
    ).toMatchObject({ kind: 'confirm', optionId: 'thomas' });
  });

  it('knows umlauts in both spellings', () => {
    const family = [option('a', 'Jörg Müller'), option('b', 'Käthe Müller')];
    expect(suggestPerson(family, 'Patient: Joerg Mueller')).toEqual(recognised('a'));
    expect(suggestPerson(family, 'Patient: Kathe Muller')).toEqual(recognised('b'));
  });

  it('finds a person who is stored with one name only', () => {
    expect(suggestPerson([option('a', 'Anna'), option('m', 'Mia')], 'Patient: Mia Berger')).toEqual(
      recognised('m'),
    );
  });

  it('prefers the name that fits better', () => {
    const family = [option('a', 'Anna-Lena Berger'), option('b', 'Anna-Maria Berger')];
    expect(suggestPerson(family, 'Patient: Anna-Maria Berger')).toEqual(recognised('b'));
  });
});

describe('suggestPerson — birth date', () => {
  it('counts without a patient marker when it is labelled as one', () => {
    expect(suggestPerson(FAMILY, 'Thomas Berger\ngeb. 24.08.2013')).toEqual(recognised('mia'));
    expect(suggestPerson(FAMILY, 'Thomas Berger\nGeburtsdatum\n24.08.2013')).toEqual(
      recognised('mia'),
    );
    expect(suggestPerson(FAMILY, 'Mia Berger, 24.08.2013')).toEqual(recognised('mia'));
  });

  it('is not mistaken for a treatment on the day a child was born', () => {
    expect(
      suggestPerson(
        FAMILY,
        lines('Anna Berger', 'Gebühren nach GOÄ', '24.08.2013  1022  Entbindung  2,3'),
      ),
    ).toMatchObject({ kind: 'confirm', optionId: 'anna' });
  });

  it('is not found inside a longer number', () => {
    expect(suggestPerson(FAMILY, 'geb. 124.08.2013')).toMatchObject({ kind: 'choose' });
    expect(suggestPerson(FAMILY, 'geb. 24.08.20134')).toMatchObject({ kind: 'choose' });
  });

  it('tells twins apart by their name', () => {
    const twins = [
      option('a', 'Ida Berger', '2013-08-24'),
      option('b', 'Emil Berger', '2013-08-24'),
    ];
    expect(suggestPerson(twins, 'Patient: Emil Berger *24.08.2013')).toEqual(recognised('b'));
    expect(suggestPerson(twins, 'Patient geb. 24.08.2013')).toEqual({
      kind: 'choose',
      hint: 'Mehrere Personen erkannt: Ida Berger, Emil Berger. Bitte auswählen.',
    });
  });
});

describe('suggestPerson — not settled', () => {
  it('asks when the name stands only in the address', () => {
    expect(suggestPerson(FAMILY, 'Herrn\nThomas Berger\nMusterweg 1')).toEqual({
      kind: 'confirm',
      optionId: 'thomas',
      name: 'Thomas Berger',
    });
  });

  it('tolerates one misread character, but not in a short name', () => {
    expect(suggestPerson(FAMILY, 'Thomas Bergr')).toMatchObject({ optionId: 'thomas' });
    expect(suggestPerson(FAMILY, 'Thomass Berger')).toMatchObject({ optionId: 'thomas' });
    expect(suggestPerson(FAMILY, 'Pia Berger')).toMatchObject({ kind: 'choose' });
    expect(suggestPerson(FAMILY, 'Thonnas Bergcr')).toMatchObject({ kind: 'choose' });
  });

  it('leaves the choice open when several persons are named', () => {
    expect(suggestPerson(FAMILY, 'Thomas Berger\nMia Berger, 14.12.2026')).toEqual({
      kind: 'choose',
      hint: 'Mehrere Personen erkannt: Thomas Berger, Mia Berger. Bitte auswählen.',
    });
  });

  it('says so when nobody is recognised', () => {
    const hint = 'Auf der Rechnung wurde keine der angelegten Personen erkannt. Bitte auswählen.';
    expect(suggestPerson(FAMILY, 'Praxis Dr. Berger\nRechnung vom 14.12.2026')).toEqual({
      kind: 'choose',
      hint,
    });
    // Options without the person behind them, or with nothing but a title as a name.
    expect(
      suggestPerson(
        [{ id: 'x', label: 'X' }, option('y', 'Dr.'), option('z', '')],
        'Patient: Dr. Mia Berger',
      ),
    ).toEqual({ kind: 'choose', hint });
  });

  it('does not guess between two contracts of the same person', () => {
    const second = option('mia-2', 'Mia Berger', '2013-08-24', 'p-mia');
    expect(suggestPerson([...FAMILY, second], 'Patient: Mia Berger')).toEqual({
      kind: 'choose',
      hint: 'Mia Berger hat mehrere Verträge. Bitte den passenden auswählen.',
    });
  });
});

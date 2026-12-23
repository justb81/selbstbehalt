// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { insuredPersonCreateSchema, type Contract, type Person } from '@selbstbehalt/shared';
import {
  breLadder,
  component,
  fullCover,
  insuredPerson,
  premium,
} from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  componentsFrom,
  contractOf,
  coverOfForm,
  insuredAlike,
  insuredWith,
  isMinor,
  NEW,
  newDraft,
  notOnContract,
  openContracts,
  personOf,
  sameNamed,
  SELF,
  shortNameOf,
  suggestedHolder,
  suggestedStart,
  takenOver,
  templatesOn,
  whatProblem,
  whereProblem,
  whoProblem,
  type WhatForm,
  type WhereForm,
} from './add-person.js';
import { familyMembers } from './family.js';

const AS_OF = new Date(2026, 5, 15);

const person = (id: string, name: string, birth_date: string | null = null): Person => ({
  id,
  name,
  birth_date,
  created_at: '2026-01-01T00:00:00Z',
});
const contract = (id: string, insurer_name: string, overrides: Partial<Contract> = {}) =>
  ({
    id,
    policyholder_id: 'anna',
    insurer_name,
    contract_number: null,
    type: 'vollversicherung',
    start_date: '2020-01-01',
    end_date: null,
    notes: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }) satisfies Contract;

const HEALTH = component({
  id: 'health',
  tariff_name: 'Junior 300',
  self_retention: 300,
  premiums: [...premium(150), ...premium(178.9, '2026-01-01'), ...premium(190, '2027-01-01')],
  included_benefits: fullCover(),
});
const ABROAD = component({
  id: 'abroad',
  kind: 'ausland',
  bre_relevant: false,
  premiums: premium(9.9),
});

const PERSONS = [
  person('anna', 'Anna Berger', '1985-03-12'),
  person('mia', 'Mia Berger', '2019-04-08'),
  person('thomas', 'Thomas Berger', '1982-11-30'),
];
const FAMILY = contract('family', 'Musterkranken AG');
const OTHER = contract('other', 'Beispiel Versicherung', { policyholder_id: 'thomas' });
const OVER = contract('over', 'Alte Kasse', { end_date: '2025-12-31' });
const CONTRACTS = [FAMILY, OTHER, OVER];
const INSURED = [
  insuredPerson({ id: 'ip-anna', contract_id: 'family', person_id: 'anna' }),
  insuredPerson({
    id: 'ip-mia',
    contract_id: 'family',
    person_id: 'mia',
    components: [HEALTH, ABROAD],
    bre_structure: breLadder('2022-01-01'),
  }),
  insuredPerson({ id: 'ip-thomas', contract_id: 'other', person_id: 'thomas' }),
  insuredPerson({ id: 'ip-old', contract_id: 'over', person_id: 'thomas' }),
];
const members = familyMembers(PERSONS, INSURED, CONTRACTS, AS_OF);
const [anna, , thomas] = members;
const names = (list: { shortName: string }[]) => list.map(({ shortName }) => shortName);

describe('who', () => {
  const form = { personId: NEW, name: 'Ben Berger', birthDate: '2026-02-12' };

  it('needs a choice or a name, and nobody is born in the future', () => {
    expect(whoProblem({ ...form, personId: null }, AS_OF)?.field).toBe('person');
    expect(whoProblem({ personId: 'mia', name: '', birthDate: '' }, AS_OF)).toBeNull();
    expect(whoProblem({ ...form, name: '  ' }, AS_OF)?.field).toBe('name');
    expect(whoProblem({ ...form, birthDate: '2026-06-16' }, AS_OF)?.field).toBe('birth');
    expect(whoProblem({ ...form, birthDate: '2026-06-15' }, AS_OF)).toBeNull();
    expect(whoProblem({ ...form, birthDate: '' }, AS_OF)).toBeNull();
  });

  it('stores what was entered', () => {
    expect(personOf({ ...form, name: ' Ben Berger ' })).toEqual({
      name: 'Ben Berger',
      birth_date: '2026-02-12',
    });
    expect(personOf({ ...form, birthDate: '' }).birth_date).toBeNull();
  });

  it('calls someone new like the rest of the family', () => {
    expect(shortNameOf(members, ' Ben Berger ')).toBe('Ben');
    expect(shortNameOf(members, 'Anna Muster')).toBe('Anna Muster');
  });

  it('recognises someone who is already there', () => {
    expect(sameNamed(members, ' anna  BERGER ')?.id).toBe('anna');
    expect(sameNamed(members, 'Anna')).toBeUndefined();
  });

  it('offers a contract only to those who are not on it', () => {
    expect(names(notOnContract(members, 'family'))).toEqual(['Thomas']);
  });

  it('says where someone is already insured', () => {
    expect(insuredWith(thomas!)).toBe('Versichert bei Beispiel Versicherung');
    expect(insuredWith({ ...thomas!, coverages: [] })).toBe('Noch nicht versichert');
  });
});

describe('where', () => {
  const form: WhereForm = {
    contractId: NEW,
    insurer: 'Neue Kasse',
    number: '',
    type: 'vollversicherung',
    holderId: SELF,
    holderName: '',
  };

  it('lists the running contracts the person is not on', () => {
    expect(openContracts(CONTRACTS, undefined, AS_OF).map(({ id }) => id)).toEqual([
      'other',
      'family',
    ]);
    expect(openContracts(CONTRACTS, anna, AS_OF)).toEqual([OTHER]);
  });

  it('describes a contract by who is insured with it', () => {
    expect(insuredAlike(members, 'family')).toBe('Wie Anna und Mia');
    expect(insuredAlike(members, 'over')).toBe('Noch niemand versichert');
  });

  it('counts someone as a child until the 18th birthday', () => {
    expect(isMinor('2008-06-16', AS_OF)).toBe(true);
    expect(isMinor('2008-06-15', AS_OF)).toBe(false);
    expect(isMinor(null, AS_OF)).toBe(false);
  });

  it('suggests a parent as the holder for a child, and adults themselves', () => {
    expect(suggestedHolder('2026-02-12', members, CONTRACTS, AS_OF)).toBe('anna');
    expect(suggestedHolder('2026-02-12', members, [], AS_OF)).toBeNull();
    expect(suggestedHolder('1990-01-01', members, CONTRACTS, AS_OF)).toBe(SELF);
    expect(suggestedHolder(null, members, CONTRACTS, AS_OF)).toBe(SELF);
  });

  it('asks for what a new contract needs, and for nothing else', () => {
    expect(whereProblem({ ...form, contractId: null })?.field).toBe('contract');
    expect(whereProblem({ ...form, contractId: 'family', insurer: '' })).toBeNull();
    expect(whereProblem({ ...form, insurer: ' ' })?.field).toBe('insurer');
    expect(whereProblem({ ...form, holderId: null })?.field).toBe('holder');
    expect(whereProblem({ ...form, holderId: NEW })?.field).toBe('holder-name');
    expect(whereProblem({ ...form, holderId: NEW, holderName: 'Eva Berger' })).toBeNull();
    expect(whereProblem(form)).toBeNull();
  });

  it('builds the contract', () => {
    expect(contractOf({ ...form, insurer: ' Neue Kasse ' }, 'anna', '2026-02-12')).toEqual({
      policyholder_id: 'anna',
      insurer_name: 'Neue Kasse',
      contract_number: null,
      type: 'vollversicherung',
      start_date: '2026-02-12',
    });
    expect(contractOf({ ...form, number: ' 4711 ' }, 'anna', '').contract_number).toBe('4711');
  });
});

describe('what', () => {
  const templates = templatesOn(members, 'family', '2026-02-12');
  const mia = templates[0]!;
  const fromMia = (start: string): WhatForm => ({
    ...componentsFrom(mia, 'vollversicherung', AS_OF),
    start,
  });
  const payload = (form: WhatForm, template = templates.at(0)) =>
    insuredPersonCreateSchema
      .omit({ contract_id: true, person_id: true })
      .parse(coverOfForm(form, template, AS_OF));

  it('puts whoever is closest in age first', () => {
    const order = (birthDate: string | null) =>
      names(templatesOn(members, 'family', birthDate).map((template) => template.person));
    expect(order('2026-02-12')).toEqual(['Mia', 'Anna']);
    expect(order('1986-01-01')).toEqual(['Anna', 'Mia']);
    expect(order(null)).toEqual(['Anna', 'Mia']);
    expect(templatesOn(members, 'over', null)).toEqual([]);
  });

  it('takes over the components with the premium of today', () => {
    const { templateId, drafts } = fromMia('');
    expect(templateId).toBe('ip-mia');
    expect(
      drafts.map(({ kind, premium, selfRetention }) => [kind, premium, selfRetention]),
    ).toEqual([
      ['kranken', 178.9, 300],
      ['ausland', 9.9, null],
    ]);
  });

  it('starts with what such a contract always contains', () => {
    const kinds = (type: 'zusatztarif' | 'beihilfe') =>
      componentsFrom(undefined, type, AS_OF).drafts.map(({ kind }) => kind);
    expect(kinds('beihilfe')).toEqual(['kranken', 'pflege']);
    expect(kinds('zusatztarif')).toEqual([]);
  });

  it('suggests the later of contract and birth, and nothing for a new contract', () => {
    expect(suggestedStart(FAMILY, '2026-02-12')).toBe('2026-02-12');
    expect(suggestedStart(FAMILY, '1985-03-12')).toBe('2020-01-01');
    expect(suggestedStart(FAMILY, null)).toBe('2020-01-01');
    expect(suggestedStart(undefined, '2026-02-12')).toBe('');
  });

  it('finds what is missing, but only in the chosen components', () => {
    const form = fromMia('2026-02-12');
    const [health, abroad] = form.drafts;
    const none = form.drafts.map((draft) => ({ ...draft, on: false }));
    expect(whatProblem(form)).toBeNull();
    expect(whatProblem({ ...form, drafts: none })?.field).toBe('components');
    expect(
      whatProblem({ ...form, drafts: [{ ...health!, premium: null, on: false }, abroad!] }),
    ).toBeNull();
    expect(whatProblem({ ...form, drafts: [health!, { ...abroad!, premium: null }] })?.field).toBe(
      'premium-1',
    );
    expect(whatProblem({ ...form, drafts: [{ ...health!, selfRetention: -5 }] })?.field).toBe(
      'retention-0',
    );
    expect(whatProblem({ ...form, start: '' })?.field).toBe('start');
  });

  it('builds the cover from what was taken over and entered', () => {
    const form = fromMia('2026-02-12');
    form.drafts[0]!.premium = 120.5;
    form.drafts.push({ ...newDraft('zahn'), premium: 12, tariffName: ' Dent ' });
    form.drafts.push({ ...newDraft('pflege'), premium: 0 }, { ...newDraft('tagegeld'), on: false });

    const { start_date, bre_structure, components } = payload(form);
    expect(start_date).toBe('2026-02-12');
    expect(bre_structure).toEqual(breLadder('2026-02-12'));
    expect(components).toEqual([
      {
        kind: 'kranken',
        tariff_name: 'Junior 300',
        self_retention: 300,
        bre_relevant: HEALTH.bre_relevant,
        included_benefits: HEALTH.included_benefits,
        premiums: premium(120.5, '2026-02-12'),
      },
      expect.objectContaining({ kind: 'ausland', bre_relevant: false }),
      {
        kind: 'zahn',
        tariff_name: 'Dent',
        self_retention: 0,
        bre_relevant: true,
        included_benefits: null,
        premiums: premium(12, '2026-02-12'),
      },
      expect.objectContaining({ kind: 'pflege', bre_relevant: false, self_retention: 0 }),
    ]);
  });

  it('does not take over the years without a claim', () => {
    expect(payload(fromMia('2025-12-31')).bre_structure?.current_streak_start).toBeNull();
    expect(payload(fromMia('2026-01-01')).bre_structure?.current_streak_start).toBe('2026-01-01');
    expect(payload(fromMia('2026-01-01'), templates[1]).bre_structure).toBeNull();
  });

  it('has no refund without someone to take it from', () => {
    const form = { ...fromMia('2026-02-12'), templateId: null };
    expect(coverOfForm(form, undefined, AS_OF).bre_structure).toBeNull();
  });

  it('says what comes along unseen', () => {
    expect(takenOver(fromMia('2026-02-12'), mia, AS_OF)).toBe(
      'Die Beiträge sind die von Mia. Bitte anpassen. ' +
        'Selbstbehalt, Rückerstattung und Leistungen kommen auch von dort.',
    );
    expect(takenOver(fromMia('2024-02-12'), mia, AS_OF)).toMatch(
      /Seit wann nichts erstattet wurde, trägst du danach unter „Rückerstattung“ ein\.$/,
    );
    const onlyAbroad = fromMia('2026-02-12');
    onlyAbroad.drafts[0]!.on = false;
    expect(takenOver(onlyAbroad, mia, AS_OF)).toMatch(/Rückerstattung kommt auch von dort\.$/);
  });

  it('says nothing more when only premiums come along', () => {
    const plain = familyMembers(
      [PERSONS[0]!],
      [insuredPerson({ contract_id: 'family', person_id: 'anna', components: [ABROAD] })],
      CONTRACTS,
      AS_OF,
    );
    const [template] = templatesOn(plain, 'family', null);
    const form = { ...componentsFrom(template, 'vollversicherung', AS_OF), start: '2026-01-01' };
    expect(takenOver(form, template!, AS_OF)).toBe(
      'Die Beiträge sind die von Anna. Bitte anpassen.',
    );
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { Contract, Person } from '@selbstbehalt/shared';
import { describe, expect, it } from 'vitest';
import {
  breLadder,
  component,
  fullCover,
  insuredPerson,
  premium,
} from '@selbstbehalt/shared/testing';

import {
  coveragesOfYear,
  familyMembers,
  findComponent,
  missingForRefund,
  monthlyPremiumOf,
} from './family.js';

const AS_OF = new Date(2026, 5, 15);

const person = (id: string, name: string): Person => ({
  id,
  name,
  birth_date: null,
  created_at: '2026-01-01T00:00:00Z',
});

const contract = (id: string, insurer_name: string, end_date: string | null = null): Contract => ({
  id,
  policyholder_id: 'p-1',
  insurer_name,
  contract_number: null,
  type: 'vollversicherung',
  start_date: '2020-01-01',
  end_date,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
});

const HEALTH = component({ id: 'health', self_retention: 600, premiums: premium(400) });
const CARE = component({ id: 'care', kind: 'pflege', premiums: premium(50) });
const DENTAL = component({ id: 'dental', kind: 'zahn', premiums: premium(2.5) });

/** Mia is insured twice, once together with her father. */
const PERSONS = [person('p-1', 'Paul Muster'), person('p-2', 'Mia Muster')];
const CONTRACTS = [contract('c-1', 'Muster-PKV'), contract('c-2', 'Beispiel-Zahn')];
const INSURED = [
  insuredPerson({ id: 'ip-1', contract_id: 'c-1', person_id: 'p-1', components: [HEALTH, CARE] }),
  insuredPerson({ id: 'ip-2', contract_id: 'c-2', person_id: 'p-2', components: [DENTAL] }),
  insuredPerson({ id: 'ip-3', contract_id: 'c-1', person_id: 'p-2', components: [HEALTH, CARE] }),
];

const members = familyMembers(PERSONS, INSURED, CONTRACTS, AS_OF);

describe('familyMembers', () => {
  it('lists everyone by name, with the covers that weigh most first', () => {
    expect(members.map(({ shortName }) => shortName)).toEqual(['Mia', 'Paul']);
    expect(members[0]!.coverages.map(({ insured }) => insured.id)).toEqual(['ip-3', 'ip-2']);
  });

  it('lists someone without any insurance', () => {
    const [ben] = familyMembers([person('p-3', 'Ben Muster')], INSURED, CONTRACTS, AS_OF);
    expect(ben!.coverages).toEqual([]);
  });

  it('leaves out a cover whose contract did not load', () => {
    const [mia] = familyMembers([PERSONS[1]!], INSURED, [CONTRACTS[0]!], AS_OF);
    expect(mia!.coverages.map(({ insured }) => insured.id)).toEqual(['ip-3']);
  });

  it('orders covers of the same size by insurer', () => {
    const [paul] = familyMembers(
      [PERSONS[0]!],
      ['c-1', 'c-2'].map((contract_id) => insuredPerson({ contract_id, person_id: 'p-1' })),
      CONTRACTS,
      AS_OF,
    );
    expect(paul!.coverages.map(({ contract }) => contract.insurer_name)).toEqual([
      'Beispiel-Zahn',
      'Muster-PKV',
    ]);
  });

  it.each([
    ['the cover', '2026-03-31', null],
    ['the contract', null, '2026-03-31'],
    ['whichever ends first', '2026-03-31', '2027-12-31'],
  ])('ends a cover with %s and moves it down', (_what, coverEnd, contractEnd) => {
    const [mia] = familyMembers(
      [PERSONS[1]!],
      [INSURED[1]!, { ...INSURED[2]!, end_date: coverEnd }],
      [contract('c-1', 'Muster-PKV', contractEnd), CONTRACTS[1]!],
      AS_OF,
    );
    expect(mia!.coverages.map(({ end, ended }) => ({ end, ended }))).toEqual([
      { end: null, ended: false },
      { end: '2026-03-31', ended: true },
    ]);
  });

  it('still covers the last day itself', () => {
    const [paul] = familyMembers(
      [PERSONS[0]!],
      [{ ...INSURED[0]!, end_date: '2026-06-15' }],
      CONTRACTS,
      AS_OF,
    );
    expect(paul!.coverages[0]).toMatchObject({ end: '2026-06-15', ended: false });
  });
});

describe('monthlyPremiumOf', () => {
  it('adds up all covers of a person', () => {
    expect(monthlyPremiumOf(members[0]!.coverages, AS_OF)).toBe(452.5);
  });

  it('leaves out what has ended', () => {
    const [first, ...rest] = members[0]!.coverages;
    expect(monthlyPremiumOf([{ ...first!, ended: true }, ...rest], AS_OF)).toBe(2.5);
  });
});

describe('coveragesOfYear', () => {
  const ids = (covers: ReturnType<typeof coveragesOfYear>) => covers.map((c) => c.insured.id);

  it('leaves out a cover without a Selbstbehalt beside one that has it', () => {
    expect(ids(coveragesOfYear(members[0]!.coverages, 2026))).toEqual(['ip-3']);
  });

  it('counts a premium refund without a Selbstbehalt as something to weigh up', () => {
    const covers = members[0]!.coverages.map((cover) => ({
      ...cover,
      insured: { ...cover.insured, bre_structure: breLadder('2024-01-01') },
    }));
    expect(ids(coveragesOfYear(covers, 2026))).toEqual(['ip-3', 'ip-2']);
  });

  it('falls back to the only insurance there is', () => {
    const dentalOnly = members[0]!.coverages.slice(1);
    expect(ids(coveragesOfYear(dentalOnly, 2026))).toEqual(['ip-2']);
  });

  it('leaves out a care insurance, which pays no invoices', () => {
    const [cover] = members[1]!.coverages;
    const careOnly = { ...cover!, insured: insuredPerson({ components: [CARE] }) };
    expect(coveragesOfYear([careOnly], 2026)).toEqual([]);
  });

  it('keeps a cover for the years before its end', () => {
    const ended = members[1]!.coverages.map((c) => ({ ...c, end: '2025-12-31', ended: true }));
    expect(ids(coveragesOfYear(ended, 2025))).toEqual(['ip-1']);
    expect(coveragesOfYear(ended, 2026)).toEqual([]);
  });
});

describe('missingForRefund', () => {
  const benefits = fullCover('ambulant');

  it('asks for the start first, then for the benefits', () => {
    expect(missingForRefund(insuredPerson({ start_date: null }))).toBe(
      'Versicherungsbeginn fehlt noch',
    );
    expect(missingForRefund(insuredPerson({ start_date: '2024-01-01' }))).toBe(
      'Leistungen fehlen noch',
    );
  });

  it('is satisfied with both', () => {
    const complete = insuredPerson({
      start_date: '2024-01-01',
      cover: { included_benefits: benefits },
    });
    expect(missingForRefund(complete)).toBeNull();
  });

  it('asks for nothing where no invoice is paid', () => {
    expect(missingForRefund(insuredPerson({ components: [CARE] }))).toBeNull();
  });
});

describe('findComponent', () => {
  it('finds a component with the person and the cover it belongs to', () => {
    const found = findComponent(members, 'p-2', 'dental');
    expect(found?.person.name).toBe('Mia Muster');
    expect(found?.cover.contract.insurer_name).toBe('Beispiel-Zahn');
    expect(found?.component.kind).toBe('zahn');
  });

  it('does not find what belongs to somebody else', () => {
    expect(findComponent(members, 'p-1', 'dental')).toBeNull();
    expect(findComponent(members, 'unknown', 'dental')).toBeNull();
  });
});

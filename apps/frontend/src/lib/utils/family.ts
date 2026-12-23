// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The household as „Familie" shows it (docs/architecture.md §5.2): persons first, each with
// everything that insures them. One person can be on several contracts, one contract can
// insure several persons.
//
// Pure and deterministic: the reference date is injected.

import {
  coverOf,
  leistungsjahrOf,
  monthlyPremiumAt,
  paysInvoices,
  roundCents,
  todayIso,
  type Contract,
  type InsuredPerson,
  type Person,
  type TariffComponent,
} from '@selbstbehalt/shared';

import { shortNames } from './invoice-groups.js';

/** What insures a person on one contract. */
export interface Coverage {
  insured: InsuredPerson;
  contract: Contract;
  /** The last day of the cover, `null` while there is none. */
  end: string | null;
  /** It is over: listed, but it costs nothing any more. */
  ended: boolean;
}

export interface FamilyMember {
  id: string;
  name: string;
  /** The first name where it tells the household apart, else the full name. */
  shortName: string;
  birthDate: string | null;
  /** Current ones first. */
  coverages: Coverage[];
}

/** The day the cover ends: with the person's own cover or with the contract. */
function endOf(insured: InsuredPerson, contract: Contract): string | null {
  const ends = [insured.end_date, contract.end_date].filter((end) => end != null);
  return ends.toSorted().at(0) ?? null;
}

export function familyMembers(
  persons: readonly Person[],
  insuredPersons: readonly InsuredPerson[],
  contracts: readonly Contract[],
  asOf: Date,
): FamilyMember[] {
  const contractOf = new Map(contracts.map((contract) => [contract.id, contract]));
  const today = todayIso(asOf);
  const sorted = persons.toSorted((a, b) => a.name.localeCompare(b.name, 'de'));
  const short = shortNames(sorted.map(({ name }) => name));

  return sorted.map(({ id, name, birth_date }, i) => ({
    id,
    name,
    shortName: short[i] ?? name,
    birthDate: birth_date ?? null,
    coverages: insuredPersons
      .filter((insured) => insured.person_id === id)
      .flatMap((insured) => {
        const contract = contractOf.get(insured.contract_id);
        if (!contract) return [];
        const end = endOf(insured, contract);
        return [{ insured, contract, end, ended: end !== null && end < today }];
      })
      .toSorted(
        (a, b) =>
          Number(a.ended) - Number(b.ended) ||
          b.insured.components.length - a.insured.components.length ||
          a.contract.insurer_name.localeCompare(b.contract.insurer_name, 'de'),
      ),
  }));
}

/** What the covers cost together per month today. */
export function monthlyPremiumOf(coverages: readonly Coverage[], asOf: Date): number {
  return roundCents(
    coverages
      .filter(({ ended }) => !ended)
      .reduce((sum, { insured }) => sum + monthlyPremiumAt(insured.components, asOf), 0),
  );
}

/**
 * The covers for which a year is worth a verdict: those invoices are submitted to and that
 * have something to weigh up, a Selbstbehalt or a premium refund. A cover without either
 * pays from the first invoice on and only speaks for itself when it is the only one.
 */
export function coveragesOfYear(coverages: readonly Coverage[], year: number): Coverage[] {
  const paying = coverages.filter(
    ({ insured, end }) =>
      insured.components.some(({ kind }) => paysInvoices(kind)) &&
      (end === null || leistungsjahrOf(end) >= year),
  );
  const weighing = paying.filter(
    ({ insured }) =>
      insured.bre_structure != null || insured.components.some((c) => c.self_retention > 0),
  );
  return weighing.length > 0 ? weighing : paying.slice(0, 1);
}

/** What has to be entered before a reimbursement can be calculated, `null` when all is there. */
export function missingForRefund(insured: InsuredPerson): string | null {
  if (coverOf(insured) !== null) return null;
  if (!insured.components.some(({ kind }) => paysInvoices(kind))) return null;
  return insured.start_date ? 'Leistungen fehlen noch' : 'Versicherungsbeginn fehlt noch';
}

/** A component with whom and what it belongs to. */
export interface ComponentContext {
  person: FamilyMember;
  cover: Coverage;
  component: TariffComponent;
}

/** `null` when the person has no such component. */
export function findComponent(
  members: readonly FamilyMember[],
  personId: string,
  componentId: string,
): ComponentContext | null {
  const person = members.find(({ id }) => id === personId);
  for (const cover of person?.coverages ?? []) {
    const component = cover.insured.components.find(({ id }) => id === componentId);
    if (person && component) return { person, cover, component };
  }
  return null;
}

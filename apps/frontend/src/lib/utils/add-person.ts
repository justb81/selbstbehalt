// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// „Person aufnehmen" in three steps (docs/architecture.md §5.2): who it is, on which
// contract, and which Bausteine. What they contain can be taken over from someone on the same
// contract, because a family is usually insured alike.
//
// Pure and deterministic: the reference date is injected.

import { differenceInCalendarDays, differenceInYears } from 'date-fns';
import {
  leistungsjahrOf,
  paysInvoices,
  premiumEntryAt,
  todayIso,
  toCalendarDate,
  type BREStructure,
  type Contract,
  type ContractCreate,
  type ContractType,
  type InsuredPersonCreate,
  type PersonCreate,
  type TariffComponent,
  type TariffComponentKind,
} from '@selbstbehalt/shared';

import type { Coverage, FamilyMember } from './family.js';
import { isAmount, type Entry, type FormProblem } from './form-problem.js';
import { shortNames } from './invoice-groups.js';

/** Stands for a person or contract that is only being entered. */
export const NEW = 'new';

const list = new Intl.ListFormat('de', { type: 'conjunction' });

/** What someone new is called in the household, like {@link FamilyMember.shortName}. */
export const shortNameOf = (members: readonly FamilyMember[], name: string): string =>
  shortNames([...members.map((member) => member.name), name.trim()]).at(-1)!;

// ── Who ──────────────────────────────────────────────────────────────────────

export interface WhoForm {
  /** Someone of the household, {@link NEW}, or `null` before anything is chosen. */
  personId: string | null;
  name: string;
  birthDate: string;
}

export function whoProblem(form: WhoForm, asOf: Date): FormProblem | null {
  if (form.personId === null) {
    return { field: 'person', message: 'Bitte auswählen, wer versichert ist.' };
  }
  if (form.personId !== NEW) return null;
  if (!form.name.trim()) return { field: 'name', message: 'Bitte einen Namen eingeben.' };
  if (form.birthDate > todayIso(asOf)) {
    return { field: 'birth', message: 'Das Geburtsdatum liegt in der Zukunft.' };
  }
  return null;
}

export const personOf = ({ name, birthDate }: WhoForm): PersonCreate => ({
  name: name.trim(),
  birth_date: birthDate || null,
});

/** „Versichert bei …", so that it is clear what comes on top. */
export function insuredWith({ coverages }: FamilyMember): string {
  const insurers = coverages.filter(({ ended }) => !ended).map((c) => c.contract.insurer_name);
  return insurers.length > 0
    ? `Versichert bei ${list.format([...new Set(insurers)])}`
    : 'Noch nicht versichert';
}

/** Someone of the household with this very name, who is probably meant. */
export function sameNamed(
  members: readonly FamilyMember[],
  name: string,
): FamilyMember | undefined {
  const key = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de');
  return members.find((member) => key(member.name) === key(name));
}

/** Everyone who is not on the contract yet. A person can be on it only once. */
export const notOnContract = (
  members: readonly FamilyMember[],
  contractId: string,
): FamilyMember[] =>
  members.filter(({ coverages }) => !coverages.some(({ contract }) => contract.id === contractId));

// ── Where ────────────────────────────────────────────────────────────────────

/** The person who is being added, as the holder of the new contract. */
export const SELF = 'self';

export interface WhereForm {
  /** A contract, {@link NEW}, or `null` before anything is chosen. */
  contractId: string | null;
  insurer: string;
  number: string;
  type: ContractType;
  /** Someone of the household, {@link SELF}, {@link NEW} with a name, or `null`. */
  holderId: string | null;
  holderName: string;
}

/** Contracts that still run and that the person is not on yet. */
export function openContracts(
  contracts: readonly Contract[],
  person: FamilyMember | undefined,
  asOf: Date,
): Contract[] {
  const taken = new Set(person?.coverages.map(({ contract }) => contract.id));
  const today = todayIso(asOf);
  return contracts
    .filter(({ id, end_date }) => !taken.has(id) && !(end_date && end_date < today))
    .toSorted((a, b) => a.insurer_name.localeCompare(b.insurer_name, 'de'));
}

/** „Wie Anna und Mia" tells contracts apart better than their number does. */
export function insuredAlike(members: readonly FamilyMember[], contractId: string): string {
  const names = coversOn(members, contractId).map(({ person }) => person.shortName);
  return names.length > 0 ? `Wie ${list.format(names)}` : 'Noch niemand versichert';
}

export const isMinor = (birthDate: string | null, asOf: Date): boolean =>
  !!birthDate && differenceInYears(asOf, toCalendarDate(birthDate)) < 18;

/** Adults hold their own contract; for a child it is whoever already holds one. */
export function suggestedHolder(
  birthDate: string | null,
  members: readonly FamilyMember[],
  contracts: readonly Contract[],
  asOf: Date,
): string | null {
  if (!isMinor(birthDate, asOf)) return SELF;
  const holders = new Set(contracts.map(({ policyholder_id }) => policyholder_id));
  return members.find(({ id }) => holders.has(id))?.id ?? null;
}

export function whereProblem(form: WhereForm): FormProblem | null {
  if (form.contractId === null) {
    return { field: 'contract', message: 'Bitte einen Vertrag auswählen.' };
  }
  if (form.contractId !== NEW) return null;
  if (!form.insurer.trim()) {
    return { field: 'insurer', message: 'Bitte den Versicherer eingeben.' };
  }
  if (form.holderId === null) {
    return { field: 'holder', message: 'Bitte den Versicherungsnehmer auswählen.' };
  }
  if (form.holderId === NEW && !form.holderName.trim()) {
    return { field: 'holder-name', message: 'Bitte einen Namen eingeben.' };
  }
  return null;
}

export const contractOf = (
  { insurer, number, type }: WhereForm,
  policyholder_id: string,
  start_date: string,
): ContractCreate => ({
  policyholder_id,
  insurer_name: insurer.trim(),
  contract_number: number.trim() || null,
  type,
  start_date,
});

// ── What ─────────────────────────────────────────────────────────────────────

/** A Tarifbaustein as it is entered. */
export interface ComponentDraft {
  on: boolean;
  kind: TariffComponentKind;
  tariffName: string;
  selfRetention: Entry;
  premium: Entry;
  /** The component of someone else it is taken over from. */
  source: TariffComponent | null;
}

export interface WhatForm {
  /** The cover the components were taken over from, `null` for none. */
  templateId: string | null;
  drafts: ComponentDraft[];
  start: string;
}

/** Someone on the same contract whose Bausteine can be taken over. */
export interface Template {
  person: FamilyMember;
  cover: Coverage;
}

const coversOn = (members: readonly FamilyMember[], contractId: string): Template[] =>
  members.flatMap((person) =>
    person.coverages
      .filter(({ contract, ended }) => contract.id === contractId && !ended)
      .map((cover) => ({ person, cover })),
  );

/** Whoever is closest in age comes first: children are insured like their siblings. */
export function templatesOn(
  members: readonly FamilyMember[],
  contractId: string,
  birthDate: string | null,
): Template[] {
  const distance = ({ person }: Template) =>
    birthDate && person.birthDate
      ? Math.abs(
          differenceInCalendarDays(toCalendarDate(birthDate), toCalendarDate(person.birthDate)),
        )
      : Number.MAX_SAFE_INTEGER;
  return coversOn(members, contractId).toSorted((a, b) => distance(a) - distance(b));
}

export const newDraft = (kind: TariffComponentKind): ComponentDraft => ({
  on: true,
  kind,
  tariffName: '',
  selfRetention: null,
  premium: null,
  source: null,
});

/**
 * The components of someone else, or else what such a contract always contains. A
 * supplementary one can be anything.
 */
export function componentsFrom(
  template: Template | undefined,
  type: ContractType,
  asOf: Date,
): Pick<WhatForm, 'templateId' | 'drafts'> {
  if (!template) {
    const usual = type === 'zusatztarif' ? [] : (['kranken', 'pflege'] as const);
    return { templateId: null, drafts: usual.map(newDraft) };
  }
  const { id, components } = template.cover.insured;
  return {
    templateId: id,
    drafts: components.map((source) => ({
      on: true,
      kind: source.kind,
      tariffName: source.tariff_name ?? '',
      selfRetention: source.self_retention || null,
      premium: premiumEntryAt(source.premiums, asOf).monthly_premium,
      source,
    })),
  };
}

/** Nobody is insured before the contract began or before being born. */
export const suggestedStart = (contract: Contract | undefined, birthDate: string | null): string =>
  contract ? [contract.start_date, birthDate ?? ''].toSorted().at(-1)! : '';

export function whatProblem({ drafts, start }: WhatForm): FormProblem | null {
  if (!drafts.some(({ on }) => on)) {
    return { field: 'components', message: 'Bitte mindestens einen Baustein auswählen.' };
  }
  for (const [i, { on, premium, selfRetention }] of drafts.entries()) {
    if (!on) continue;
    if (!isAmount(premium)) {
      return { field: `premium-${i}`, message: 'Bitte den Beitrag im Monat eingeben.' };
    }
    if (selfRetention !== null && !isAmount(selfRetention)) {
      return { field: `retention-${i}`, message: 'Bitte einen Betrag in Euro eingeben.' };
    }
  }
  if (!start) return { field: 'start', message: 'Bitte den Beginn der Versicherung eingeben.' };
  return null;
}

/**
 * The ladder of someone else. How long they had no claims says nothing about the new person:
 * those years begin with the cover, and are unknown when it began before this year.
 */
function refundFrom(template: Template, start: string, asOf: Date): BREStructure | null {
  const ladder = template.cover.insured.bre_structure;
  if (!ladder) return null;
  const isFresh = leistungsjahrOf(start) >= leistungsjahrOf(asOf);
  return { ...ladder, current_streak_start: isFresh ? start : null };
}

/** The entered cover; only valid without a {@link whatProblem}. */
export function coverOfForm(
  { drafts, start }: WhatForm,
  template: Template | undefined,
  asOf: Date,
): Omit<InsuredPersonCreate, 'contract_id' | 'person_id'> {
  return {
    start_date: start,
    bre_structure: template ? refundFrom(template, start, asOf) : null,
    components: drafts
      .filter(({ on }) => on)
      .map(({ kind, tariffName, selfRetention, premium, source }) => ({
        kind,
        tariff_name: tariffName.trim() || null,
        self_retention: selfRetention ?? 0,
        bre_relevant: source?.bre_relevant ?? paysInvoices(kind),
        included_benefits: source?.included_benefits ?? null,
        premiums: [{ valid_from: start, monthly_premium: premium! }],
      })),
  };
}

/** What comes along from someone else besides the premiums that are on screen. */
export function takenOver({ drafts, start }: WhatForm, template: Template, asOf: Date): string {
  const sources = drafts.filter(({ on }) => on).flatMap(({ source }) => source ?? []);
  const refund = template.cover.insured.bre_structure;
  const words = [
    sources.some(({ self_retention }) => self_retention > 0) && 'Selbstbehalt',
    refund && 'Rückerstattung',
    sources.some(({ included_benefits }) => included_benefits) && 'Leistungen',
  ].filter((word) => typeof word === 'string');
  const { shortName } = template.person;
  const premiums = `Die Beiträge sind die von ${shortName}. Bitte anpassen.`;
  if (words.length === 0) return premiums;

  const verb = words.length === 1 && words[0] !== 'Leistungen' ? 'kommt' : 'kommen';
  const hint =
    refund && start && leistungsjahrOf(start) < leistungsjahrOf(asOf)
      ? ' Seit wann nichts erstattet wurde, trägst du danach unter „Rückerstattung“ ein.'
      : '';
  return `${premiums} ${list.format(words)} ${verb} auch von dort.${hint}`;
}

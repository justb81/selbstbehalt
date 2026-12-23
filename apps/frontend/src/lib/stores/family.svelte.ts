// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The data behind all pages of „Familie" (docs/architecture.md §5.2). They show the same
// persons and contracts from different sides, so the layout loads them once and hands them
// down. After a change a page calls `load()`, and the list beside it follows.

import { createContext } from 'svelte';
import {
  type Contract,
  type InsuredPerson,
  type InvoiceWithPositions,
  type Person,
  type TariffComponent,
} from '@selbstbehalt/shared';

import { api } from '#lib/api/index.js';
import { familyMembers, type FamilyMember } from '#lib/utils/family.js';
import { settledTuple } from '#lib/utils/partial-load.js';

export class Family {
  readonly asOf: Date;

  // `null` = did not load, kept apart from "there are none" (issue #381).
  persons = $state.raw<Person[] | null>(null);
  insuredPersons = $state.raw<InsuredPerson[] | null>(null);
  contracts = $state.raw<Contract[] | null>(null);
  /** All of them, because what one means depends on the others of the year (§8.5). */
  invoices = $state.raw<InvoiceWithPositions[] | null>(null);
  /** The first load is over, successful or not. */
  loaded = $state(false);

  /** Everything a page about a person or a contract cannot do without has arrived. */
  readonly complete = $derived(
    this.persons !== null && this.insuredPersons !== null && this.contracts !== null,
  );
  readonly members: FamilyMember[];

  constructor(asOf: Date) {
    this.asOf = asOf;
    this.members = $derived(
      familyMembers(this.persons ?? [], this.insuredPersons ?? [], this.contracts ?? [], asOf),
    );
  }

  /** What is on screen stays there until something newer has arrived. */
  async load(): Promise<void> {
    const results = await Promise.allSettled([
      api.persons.list(),
      api.insured.listAll(),
      api.contracts.list(),
      api.invoices.listWithPositions(),
    ]);
    const [persons, insuredPersons, contracts, invoices] = settledTuple(results);
    this.persons = persons ?? this.persons;
    this.insuredPersons = insuredPersons ?? this.insuredPersons;
    this.contracts = contracts ?? this.contracts;
    this.invoices = invoices ?? this.invoices;
    this.loaded = true;
  }

  /**
   * Shows a change that waits for the connection. What is entered next builds on it, or
   * sending both later would undo the first.
   */
  patchComponent(id: string, change: Partial<TariffComponent>): void {
    this.insuredPersons =
      this.insuredPersons?.map((insured) => ({
        ...insured,
        components: insured.components.map((c) => (c.id === id ? { ...c, ...change } : c)),
      })) ?? null;
  }
}

export const [getFamily, setFamily] = createContext<Family>();

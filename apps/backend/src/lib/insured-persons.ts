// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reading insured persons the way the API returns them: with the name from `persons` and
// the components of their cover (§5.5). `components` is sorted, the main one first, which
// is what `componentFor` relies on.

import { compareComponents, type InsuredPerson, type TariffComponent } from '@selbstbehalt/shared';
import { eq, getTableColumns, inArray, type SQL } from 'drizzle-orm';

import type { Executor } from '../db/client.js';
import { insuredPersons, persons, tariffComponents } from '../db/schema.js';

/** The components by insured person: of the given ones, or of everybody. */
export function loadComponents(
  db: Executor,
  insuredPersonIds?: string[],
): Map<string, TariffComponent[]> {
  const rows: TariffComponent[] = db
    .select()
    .from(tariffComponents)
    .where(
      insuredPersonIds ? inArray(tariffComponents.insured_person_id, insuredPersonIds) : undefined,
    )
    .all();
  const byPerson = new Map<string, TariffComponent[]>();
  for (const row of rows.sort(compareComponents)) {
    const components = byPerson.get(row.insured_person_id);
    if (components) components.push(row);
    else byPerson.set(row.insured_person_id, [row]);
  }
  return byPerson;
}

// `person_id` is NOT NULL with a FK, so the inner join never drops a row and the name is
// always present: tariff and KVNR are identical for siblings on one tariff (#358).
export function readInsuredPersons(db: Executor, where?: SQL): InsuredPerson[] {
  const rows = db
    .select({ ...getTableColumns(insuredPersons), person_name: persons.name })
    .from(insuredPersons)
    .innerJoin(persons, eq(insuredPersons.person_id, persons.id))
    .where(where)
    .all();
  const components = loadComponents(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, components: components.get(row.id) ?? [] }));
}

export function findInsuredPerson(db: Executor, id: string): InsuredPerson | undefined {
  return readInsuredPersons(db, eq(insuredPersons.id, id))[0];
}

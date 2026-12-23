// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The one place that decides how a Person and a versicherte Person are named in the UI.

import type { Person } from '../schemas/person.js';
import { formatDate } from './date.js';

/**
 * The fields a label may be derived from. Kept structural (rather than a
 * `Pick<InsuredPerson, …>`) so callers holding a partially built row — a form
 * draft, a test fixture — can label it too.
 */
export interface InsuredPersonLabelSource {
  person_name?: string | null;
  kvnr?: string | null;
}

/**
 * Display name of a versicherte Person: her name, as joined from `persons`.
 *
 * The KVNR is a fallback only, for rows built client-side (#351, #358). The last resort
 * is the generic term, never „Unbekannt": the person is known, only unnamed in this payload.
 */
export function insuredPersonLabel(insuredPerson: InsuredPersonLabelSource): string {
  return insuredPerson.person_name?.trim() || insuredPerson.kvnr?.trim() || 'Versicherte Person';
}

/**
 * Display name of a natural person. `withBirthDate` appends the birth date, when
 * one is stored, for pickers where two persons may share a name.
 */
export function personLabel(
  person: Pick<Person, 'name' | 'birth_date'>,
  { withBirthDate = false }: { withBirthDate?: boolean } = {},
): string {
  if (!withBirthDate || !person.birth_date) return person.name;
  return `${person.name} (geb. ${formatDate(person.birth_date)})`;
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the pages of one Tarifbaustein load (docs/architecture.md §5.2). A component is only
// ever read with its insured person.

import type { InsuredPerson, TariffComponent } from '@selbstbehalt/shared';

import { api } from './index.js';

export interface ComponentContext {
  person: InsuredPerson;
  component: TariffComponent;
  /** `null` when the contract could not be loaded. */
  insurerName: string | null;
}

export async function loadComponentContext(
  insuredId: string,
  componentId: string,
): Promise<ComponentContext> {
  const person = await api.insured.get(insuredId);
  const component = person.components.find(({ id }) => id === componentId);
  if (!component) throw new Error('Diesen Baustein gibt es nicht mehr.');
  let insurerName: string | null = null;
  try {
    insurerName = (await api.contracts.get(person.contract_id)).insurer_name;
  } catch {
    // Only named in the subtitle.
  }
  return { person, component, insurerName };
}

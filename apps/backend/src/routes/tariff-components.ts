// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Tarifbausteine (§5.4, §5.5): what an insured person's cover on one contract consists of.
// They are read with the insured person, so there is no GET here.
//
//   POST   /api/insured/:id/components
//   PUT    /api/tariff-components/:id
//   DELETE /api/tariff-components/:id
//   PUT    /api/contracts/:id/premiums     (new premiums of one contract from one day on)

import {
  BENEFIT_CATEGORY_LABELS,
  contractPremiumsSchema,
  duplicateBenefitCategory,
  tariffComponentCreateSchema,
  tariffComponentUpdateSchema,
  type TariffComponent,
} from '@selbstbehalt/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import type { Database } from '../db/client.js';
import { contracts, insuredPersons, tariffComponents } from '../db/schema.js';
import {
  assertExists,
  deleteOr404,
  findById,
  requireRow,
  updateOrReturn,
} from '../lib/db-helpers.js';
import { loadComponents, readInsuredPersons } from '../lib/insured-persons.js';
import { idParam, jsonBody } from '../lib/validation.js';

/** Two components for one benefit area would leave open which Selbstbehalt applies. */
export function assertDistinctBenefits(
  components: readonly Pick<TariffComponent, 'included_benefits'>[],
): void {
  const category = duplicateBenefitCategory(components);
  if (category) {
    throw new HTTPException(409, {
      message: `„${BENEFIT_CATEGORY_LABELS[category]}“ ist schon in einem anderen Baustein eingetragen`,
    });
  }
}

export function createTariffComponentsRoute(db: Database) {
  const componentsOf = (insuredPersonId: string) =>
    loadComponents(db, [insuredPersonId]).get(insuredPersonId) ?? [];
  const requireComponent = (id: string): TariffComponent =>
    requireRow(() => findById(db, tariffComponents, id), 'Baustein nicht gefunden');

  return new Hono()
    .post('/insured/:id/components', idParam, jsonBody(tariffComponentCreateSchema), (c) => {
      const { id } = c.req.valid('param');
      assertExists(db, insuredPersons, id, 'Versicherte Person nicht gefunden');
      const input = c.req.valid('json');
      assertDistinctBenefits([...componentsOf(id), input]);
      const row: TariffComponent = db
        .insert(tariffComponents)
        .values({ ...input, insured_person_id: id })
        .returning()
        .get();
      return c.json(row, 201);
    })
    .put('/tariff-components/:id', idParam, jsonBody(tariffComponentUpdateSchema), (c) => {
      const { id } = c.req.valid('param');
      const existing = requireComponent(id);
      const input = c.req.valid('json');
      const siblings = componentsOf(existing.insured_person_id).filter((s) => s.id !== id);
      assertDistinctBenefits([...siblings, { ...existing, ...input }]);
      const row: TariffComponent = updateOrReturn(
        input,
        () =>
          db
            .update(tariffComponents)
            .set(input)
            .where(eq(tariffComponents.id, id))
            .returning()
            .get()!,
        existing,
      );
      return c.json(row);
    })
    .delete('/tariff-components/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      const { insured_person_id } = requireComponent(id);
      if (componentsOf(insured_person_id).length === 1) {
        throw new HTTPException(409, {
          message: 'Der einzige Baustein einer versicherten Person kann nicht gelöscht werden',
        });
      }
      return c.body(deleteOr404(db, tariffComponents, id, 'Baustein nicht gefunden'), 204);
    })
    .put('/contracts/:id/premiums', idParam, jsonBody(contractPremiumsSchema), (c) => {
      const { id } = c.req.valid('param');
      assertExists(db, contracts, id, 'Vertrag nicht gefunden');
      const { valid_from, premiums } = c.req.valid('json');
      const ofContract = () => readInsuredPersons(db, eq(insuredPersons.contract_id, id));
      const components = new Map(
        ofContract().flatMap((person) => person.components.map((row) => [row.id, row])),
      );
      db.transaction((tx) => {
        for (const { component_id, monthly_premium } of premiums) {
          const component = components.get(component_id);
          if (!component) {
            throw new HTTPException(400, {
              message: `Baustein ${component_id} gehört nicht zu diesem Vertrag`,
            });
          }
          // An entry for the same day is corrected, any other one stays as history.
          const history = [
            ...component.premiums.filter((entry) => entry.valid_from !== valid_from),
            { valid_from, monthly_premium },
          ].sort((a, b) => a.valid_from.localeCompare(b.valid_from));
          tx.update(tariffComponents)
            .set({ premiums: history })
            .where(eq(tariffComponents.id, component_id))
            .run();
        }
      });
      return c.json(ofContract());
    });
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Versicherte-Personen endpoints (§5.4). A contract (Hauptvertrag) covers one or
// more insured persons, each with its own Krankenversichertennummer (KVNR), BRE
// structure and Tarifbausteine. Listing and creation are nested under their contract;
// item operations live at `/api/insured/:id`. A person is created with their first
// components; later changes to those go through `tariff-components.ts`.
//
//   GET    /api/insured                       (all, optional ?contract_id=)
//   GET    /api/contracts/:contractId/insured
//   POST   /api/contracts/:contractId/insured
//   GET    /api/insured/:id
//   PUT    /api/insured/:id
//   DELETE /api/insured/:id

import { insuredPersonCreateSchema, insuredPersonUpdateSchema, uuid } from '@selbstbehalt/shared';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import type { Database } from '../db/client.js';
import { contracts, insuredPersons, persons, tariffComponents } from '../db/schema.js';
import { deleteWithInvoices } from '../lib/cascade-delete.js';
import { assertFkExists, requireRow, updateOrReturn } from '../lib/db-helpers.js';
import { findInsuredPerson, readInsuredPersons } from '../lib/insured-persons.js';
import { idParam, jsonBody, pathParams, queryParams } from '../lib/validation.js';
import { assertDistinctBenefits } from './tariff-components.js';

const listQuerySchema = z.object({ contract_id: uuid.optional() });

const contractParams = pathParams(z.object({ contractId: uuid }));

// The nested create takes its contract from the path, so the body omits it.
const nestedCreateSchema = insuredPersonCreateSchema.omit({ contract_id: true });

// A person may be insured only once per contract (unique index on
// (contract_id, person_id), §5.5). Reject a colliding pair with a clear 409
// instead of letting the DB raise an opaque constraint error. `exceptId` skips
// the row being updated so a no-op PUT does not collide with itself.
function assertNoDuplicateInsured(
  db: Database,
  contractId: string,
  personId: string,
  exceptId?: string,
): void {
  const where = and(
    eq(insuredPersons.contract_id, contractId),
    eq(insuredPersons.person_id, personId),
    ...(exceptId ? [ne(insuredPersons.id, exceptId)] : []),
  );
  const row = db.select({ id: insuredPersons.id }).from(insuredPersons).where(where).get();
  if (row) {
    throw new HTTPException(409, {
      message: `Person ${personId} ist auf Vertrag ${contractId} bereits versichert`,
    });
  }
}

export function createInsuredRoute(db: Database) {
  return (
    new Hono()
      // Flat list across all contracts — the household view every entry page needs.
      // Without it each page fanned out with one request per contract (N+1, #463).
      // Registered before `/insured/:id` so the bare path is never read as an id.
      .get('/insured', queryParams(listQuerySchema), (c) => {
        const { contract_id } = c.req.valid('query');
        return c.json(
          readInsuredPersons(
            db,
            contract_id ? eq(insuredPersons.contract_id, contract_id) : undefined,
          ),
        );
      })
      .get('/contracts/:contractId/insured', contractParams, (c) => {
        const { contractId } = c.req.valid('param');
        assertFkExists(db, contracts, contractId, `Vertrag ${contractId} existiert nicht`);
        return c.json(readInsuredPersons(db, eq(insuredPersons.contract_id, contractId)));
      })
      .post('/contracts/:contractId/insured', contractParams, jsonBody(nestedCreateSchema), (c) => {
        const { contractId } = c.req.valid('param');
        assertFkExists(db, contracts, contractId, `Vertrag ${contractId} existiert nicht`);
        const { components, ...input } = c.req.valid('json');
        assertFkExists(db, persons, input.person_id, `Person ${input.person_id} existiert nicht`);
        assertNoDuplicateInsured(db, contractId, input.person_id);
        assertDistinctBenefits(components);
        const id = db.transaction((tx) => {
          const { id } = tx
            .insert(insuredPersons)
            .values({ ...input, contract_id: contractId })
            .returning({ id: insuredPersons.id })
            .get();
          tx.insert(tariffComponents)
            .values(components.map((component) => ({ ...component, insured_person_id: id })))
            .run();
          return id;
        });
        return c.json(findInsuredPerson(db, id)!, 201);
      })
      .get('/insured/:id', idParam, (c) => {
        const { id } = c.req.valid('param');
        const row = requireRow(
          () => findInsuredPerson(db, id),
          'Versicherte Person nicht gefunden',
        );
        return c.json(row);
      })
      .put('/insured/:id', idParam, jsonBody(insuredPersonUpdateSchema), (c) => {
        const { id } = c.req.valid('param');
        const existing = requireRow(
          () => findInsuredPerson(db, id),
          'Versicherte Person nicht gefunden',
        );
        const input = c.req.valid('json');
        if (input.contract_id !== undefined)
          assertFkExists(
            db,
            contracts,
            input.contract_id,
            `Vertrag ${input.contract_id} existiert nicht`,
          );
        if (input.person_id !== undefined)
          assertFkExists(db, persons, input.person_id, `Person ${input.person_id} existiert nicht`);
        // Re-pointing the row at another contract/person must not collide with an
        // existing (contract, person) pair.
        if (input.contract_id !== undefined || input.person_id !== undefined) {
          assertNoDuplicateInsured(
            db,
            input.contract_id ?? existing.contract_id,
            input.person_id ?? existing.person_id,
            id,
          );
        }

        const row = updateOrReturn(
          input,
          () => {
            db.update(insuredPersons).set(input).where(eq(insuredPersons.id, id)).run();
            return findInsuredPerson(db, id)!;
          },
          existing,
        );
        return c.json(row);
      })
      .delete('/insured/:id', idParam, (c) => {
        const { id } = c.req.valid('param');
        // Cascades to the insured person's invoices (and their positions and
        // submissions) and BRE periods (FK ON DELETE CASCADE, §5.5).
        return c.body(
          deleteWithInvoices(db, insuredPersons, id, 'Versicherte Person nicht gefunden'),
          204,
        );
      })
  );
}

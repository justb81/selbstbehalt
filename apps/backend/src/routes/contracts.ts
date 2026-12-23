// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/contracts` CRUD (§5.4, issue #11). A contract is the Hauptvertrag
// (Vollversicherung / Zusatztarif / Beihilfe): insurer, contract number and the
// Versicherungsnehmer (`policyholder_id`). The tariff-specific cover — tariff,
// Selbstbehalt, BRE structure, benefits — lives per versicherte Person in
// `/api/contracts/:id/insured` (see `insured.ts`). Payloads are validated
// against the shared Zod schemas.

import {
  contractCreateSchema,
  contractUpdateSchema,
  uuid,
  type Contract,
} from '@selbstbehalt/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { Database } from '../db/client.js';
import { contracts, persons } from '../db/schema.js';
import { deleteWithInvoices } from '../lib/cascade-delete.js';
import { assertFkExists, findById, requireRow, updateOrReturn } from '../lib/db-helpers.js';
import { idParam, jsonBody, queryParams } from '../lib/validation.js';

const listQuerySchema = z.object({ policyholder_id: uuid.optional() });

export function createContractsRoute(db: Database) {
  return new Hono()
    .get('/', queryParams(listQuerySchema), (c) => {
      const { policyholder_id } = c.req.valid('query');
      const rows = db
        .select()
        .from(contracts)
        .where(policyholder_id ? eq(contracts.policyholder_id, policyholder_id) : undefined)
        .all();
      const body: Contract[] = rows;
      return c.json(body);
    })
    .post('/', jsonBody(contractCreateSchema), (c) => {
      const input = c.req.valid('json');
      assertFkExists(
        db,
        persons,
        input.policyholder_id,
        `Person ${input.policyholder_id} existiert nicht`,
      );
      const row = db.insert(contracts).values(input).returning().get();
      return c.json(row, 201);
    })
    .get('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      const row = requireRow(() => findById(db, contracts, id), 'Vertrag nicht gefunden');
      return c.json(row);
    })
    .put('/:id', idParam, jsonBody(contractUpdateSchema), (c) => {
      const { id } = c.req.valid('param');
      const existing = requireRow(() => findById(db, contracts, id), 'Vertrag nicht gefunden');
      const input = c.req.valid('json');
      if (input.policyholder_id !== undefined)
        assertFkExists(
          db,
          persons,
          input.policyholder_id,
          `Person ${input.policyholder_id} existiert nicht`,
        );

      const row = updateOrReturn(
        input,
        () => db.update(contracts).set(input).where(eq(contracts.id, id)).returning().get()!,
        existing,
      );
      return c.json(row);
    })
    .delete('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      // Deleting a contract cascades to its insured persons and, through them,
      // to their invoices, positions, submissions and BRE periods (FK ON DELETE
      // CASCADE, §5.5) — the defined behaviour for dependent records.
      return c.body(deleteWithInvoices(db, contracts, id, 'Vertrag nicht gefunden'), 204);
    });
}

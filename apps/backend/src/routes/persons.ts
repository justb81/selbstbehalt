// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/persons` CRUD (§5.4, issue #35). Persons are the identity layer:
// a person may be Versicherungsnehmer on one or more contracts and/or a
// versicherte Person on one or more contracts. The person row itself carries
// only name and optional birth date; relationships live in `contracts` and
// `insured_persons`.

import { personCreateSchema, personUpdateSchema, type Person } from '@selbstbehalt/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

import type { Database } from '../db/client.js';
import { persons } from '../db/schema.js';
import { deleteWithInvoices } from '../lib/cascade-delete.js';
import { findById, requireRow, updateOrReturn } from '../lib/db-helpers.js';
import { idParam, jsonBody } from '../lib/validation.js';

export function createPersonsRoute(db: Database) {
  return new Hono()
    .get('/', (c) => {
      const rows = db.select().from(persons).all();
      const body: Person[] = rows;
      return c.json(body);
    })
    .post('/', jsonBody(personCreateSchema), (c) => {
      const input = c.req.valid('json');
      const row = db.insert(persons).values(input).returning().get();
      return c.json(row, 201);
    })
    .get('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      return c.json(requireRow(() => findById(db, persons, id), 'Person nicht gefunden'));
    })
    .put('/:id', idParam, jsonBody(personUpdateSchema), (c) => {
      const { id } = c.req.valid('param');
      const existing = requireRow(() => findById(db, persons, id), 'Person nicht gefunden');
      const changes = c.req.valid('json');
      const row = updateOrReturn(
        changes,
        () => db.update(persons).set(changes).where(eq(persons.id, id)).returning().get()!,
        existing,
      );
      return c.json(row);
    })
    .delete('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      // Cascade: contracts, insured_persons, invoices, positions, submissions,
      // and BRE periods for this person are all removed by FK ON DELETE CASCADE.
      return c.body(deleteWithInvoices(db, persons, id, 'Person nicht gefunden'), 204);
    });
}

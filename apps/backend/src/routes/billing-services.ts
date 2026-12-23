// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/billing-services` (§5.4). A billing service comes into being by saving an invoice
// (`lib/billing-services.ts`); this route corrects it and adds how to reach it.

import {
  billingServiceMergeSchema,
  billingServiceUpdateSchema,
  type BillingService,
} from '@selbstbehalt/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import type { Database } from '../db/client.js';
import { billingServices } from '../db/schema.js';
import {
  findBillingServiceByName,
  loadBillingServices,
  mergeBillingServices,
  renameBillingService,
  type BillingServiceRow,
} from '../lib/billing-services.js';
import { deleteOr404, findById, requireRow } from '../lib/db-helpers.js';
import { idParam, jsonBody } from '../lib/validation.js';

const NOT_FOUND = 'Abrechnungsstelle nicht gefunden';

export function createBillingServicesRoute(db: Database) {
  const detail = (id: string): BillingService =>
    requireRow(() => loadBillingServices(db).find((row) => row.id === id), NOT_FOUND);

  return new Hono()
    .get('/', (c) => c.json(loadBillingServices(db)))
    .get('/:id', idParam, (c) => c.json(detail(c.req.valid('param').id)))
    .put('/:id', idParam, jsonBody(billingServiceUpdateSchema), (c) => {
      const { id } = c.req.valid('param');
      const existing = requireRow(() => findById(db, billingServices, id), NOT_FOUND);
      const { name, ...changes } = c.req.valid('json');
      db.transaction((tx) => {
        if (Object.keys(changes).length > 0) {
          tx.update(billingServices).set(changes).where(eq(billingServices.id, id)).run();
        }
        if (name === undefined || name === existing.name) return;
        const other = findBillingServiceByName(tx, name);
        if (other && other.id !== id) {
          // Two of one name could not be told apart when the next invoice comes.
          throw new HTTPException(409, {
            message: `Eine Abrechnungsstelle „${other.name}“ gibt es schon`,
          });
        }
        renameBillingService(tx, existing, name);
      });
      return c.json(detail(id));
    })
    .post('/:id/merge', idParam, jsonBody(billingServiceMergeSchema), (c) => {
      const { id } = c.req.valid('param');
      const { source_id } = c.req.valid('json');
      if (id === source_id) {
        throw new HTTPException(400, { message: 'Das ist zweimal dieselbe Abrechnungsstelle' });
      }
      const [target, source] = [id, source_id].map((serviceId) =>
        requireRow(() => findById(db, billingServices, serviceId), NOT_FOUND),
      ) as [BillingServiceRow, BillingServiceRow];
      db.transaction((tx) => mergeBillingServices(tx, target, source));
      return c.json(detail(id));
    })
    .delete('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      if (detail(id).invoice_count > 0) {
        throw new HTTPException(409, {
          message: 'Zu dieser Abrechnungsstelle gibt es noch Rechnungen',
        });
      }
      return c.body(deleteOr404(db, billingServices, id, NOT_FOUND), 204);
    });
}

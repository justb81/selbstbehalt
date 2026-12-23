// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/providers` CRUD (§5.4, issue #361). Practices normally come into being by saving
// an invoice (`lib/providers.ts`); this route corrects them and adds how to reach them.

import {
  providerCreateSchema,
  providerMergeSchema,
  providerNameKey,
  providerUpdateSchema,
  type Provider,
} from '@selbstbehalt/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import type { Database, Executor } from '../db/client.js';
import { providerAliases, providers } from '../db/schema.js';
import { deleteOr404, findById, requireRow } from '../lib/db-helpers.js';
import {
  findProviderByName,
  learnAlias,
  loadProviders,
  mergeProviders,
  renameProvider,
  type ProviderRow,
} from '../lib/providers.js';
import { idParam, jsonBody } from '../lib/validation.js';

/** Two practices of one name could not be told apart when the next invoice comes. */
function assertNameIsFree(db: Executor, name: string, ownId?: string): void {
  const other = findProviderByName(db, name);
  if (other && other.id !== ownId) {
    throw new HTTPException(409, { message: `Eine Praxis „${other.name}“ gibt es schon` });
  }
}

export function createProvidersRoute(db: Database) {
  const detail = (id: string): Provider =>
    requireRow(() => loadProviders(db).find((row) => row.id === id), 'Praxis nicht gefunden');

  return new Hono()
    .get('/', (c) => c.json(loadProviders(db)))
    .post('/', jsonBody(providerCreateSchema), (c) => {
      const input = c.req.valid('json');
      assertNameIsFree(db, input.name);
      const { id } = db.insert(providers).values(input).returning().get();
      return c.json(detail(id), 201);
    })
    .get('/:id', idParam, (c) => c.json(detail(c.req.valid('param').id)))
    .put('/:id', idParam, jsonBody(providerUpdateSchema), (c) => {
      const { id } = c.req.valid('param');
      const existing = requireRow(() => findById(db, providers, id), 'Praxis nicht gefunden');
      const { name, aliases, ...changes } = c.req.valid('json');
      db.transaction((tx) => {
        if (Object.keys(changes).length > 0) {
          tx.update(providers).set(changes).where(eq(providers.id, id)).run();
        }
        if (aliases) {
          tx.delete(providerAliases).where(eq(providerAliases.provider_id, id)).run();
          for (const alias of aliases) learnAlias(tx, existing, alias);
        }
        if (name !== undefined && name !== existing.name) {
          if (providerNameKey(name) !== providerNameKey(existing.name)) {
            assertNameIsFree(tx, name, id);
          }
          renameProvider(tx, existing, name);
        }
      });
      return c.json(detail(id));
    })
    .post('/:id/merge', idParam, jsonBody(providerMergeSchema), (c) => {
      const { id } = c.req.valid('param');
      const { source_id } = c.req.valid('json');
      if (id === source_id) {
        throw new HTTPException(400, { message: 'Das ist zweimal dieselbe Praxis' });
      }
      const [target, source] = [id, source_id].map((providerId) =>
        requireRow(() => findById(db, providers, providerId), 'Praxis nicht gefunden'),
      ) as [ProviderRow, ProviderRow];
      db.transaction((tx) => mergeProviders(tx, target, source));
      return c.json(detail(id));
    })
    .delete('/:id', idParam, (c) => {
      const { id } = c.req.valid('param');
      if (detail(id).invoice_count > 0) {
        throw new HTTPException(409, {
          message: 'Zu dieser Praxis gibt es noch Rechnungen',
        });
      }
      return c.body(deleteOr404(db, providers, id, 'Praxis nicht gefunden'), 204);
    });
}

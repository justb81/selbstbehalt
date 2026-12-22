// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Shared DB-level helpers for the REST route modules. Each helper collapses a
// recurring pattern of the route files.

import { eq } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { HTTPException } from 'hono/http-exception';

import type { Executor } from '../db/client.js';

type TableWithId = SQLiteTable & { id: SQLiteColumn };

/** The row of `table` with `id`, or `undefined` if there is none. */
export function findById<T extends TableWithId>(
  db: Executor,
  table: T,
  id: string,
): T['$inferSelect'] | undefined {
  return db
    .select()
    .from(table as TableWithId)
    .where(eq(table.id, id))
    .get();
}

function exists(db: Executor, table: TableWithId, id: string): boolean {
  return db.select({ id: table.id }).from(table).where(eq(table.id, id)).get() !== undefined;
}

/**
 * Check that a row with `id` exists in `table`, throwing HTTP 400 if not.
 * Used as a FK pre-check — gives a clear message before the DB would raise an
 * opaque constraint error.
 */
export function assertFkExists(
  db: Executor,
  table: TableWithId,
  id: string,
  message: string,
): void {
  if (!exists(db, table, id)) throw new HTTPException(400, { message });
}

/** Like {@link assertFkExists} for the addressed resource itself: HTTP 404 if missing. */
export function assertExists(db: Executor, table: TableWithId, id: string, message: string): void {
  if (!exists(db, table, id)) throw new HTTPException(404, { message });
}

/**
 * Delete the row with `id`, throwing HTTP 404 if there was none. Returns the
 * body of the 204 response: `return c.body(deleteOr404(...), 204)`.
 */
export function deleteOr404(db: Executor, table: TableWithId, id: string, message: string): null {
  const deleted = db.delete(table).where(eq(table.id, id)).returning({ id: table.id }).get();
  if (!deleted) throw new HTTPException(404, { message });
  return null;
}

/**
 * Call `fetch()` and return its result, throwing HTTP 404 with `message` when
 * `fetch()` returns `undefined`. {@link findById} or a route's own `findX()` is a
 * natural fit for the `fetch` argument.
 */
export function requireRow<T>(fetch: () => T | undefined, message: string): T {
  const row = fetch();
  if (!row) throw new HTTPException(404, { message });
  return row;
}

/**
 * If `changes` has any keys, call `doUpdate()` and return its result; otherwise
 * return `fallback` without issuing an UPDATE. Implements the no-op PUT idiom
 * shared by the contract, insured-person, and submission update handlers.
 */
export function updateOrReturn<T>(
  changes: Record<string, unknown>,
  doUpdate: () => T,
  fallback: T,
): T {
  return Object.keys(changes).length > 0 ? doUpdate() : fallback;
}

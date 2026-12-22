// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { HealthBody } from '@selbstbehalt/shared';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';

import type { Database } from '../db/client.js';

const SERVICE = 'selbstbehalt-backend';

/** Whether the database answers a trivial query. Never throws. */
function pingDatabase(db: Database): boolean {
  try {
    db.get(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Liveness/readiness probe. Returns 200 when the database answers, 503 when it
 * does not, so orchestrators can distinguish "process alive" from "ready".
 * Intentionally unauthenticated (mounted before the API-key middleware).
 */
export function createHealthRoute(db: Database) {
  return new Hono().get('/', (c) => {
    const dbUp = pingDatabase(db);
    const body: HealthBody = {
      status: dbUp ? 'ok' : 'degraded',
      service: SERVICE,
      db: dbUp ? 'up' : 'down',
    };
    return c.json(body, dbUp ? 200 : 503);
  });
}

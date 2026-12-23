// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Shared setup of the backend tests: an app on a fresh, migrated in-memory
// database, and the Person → Vertrag → versicherte Person chain most routes need.

import { MUSTERMANN_ERIKA, MUSTERMANN_INSURER, premium } from '@selbstbehalt/shared/testing';
import { afterEach, beforeEach } from 'vitest';

import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDb, type Database, type DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { contracts, insuredPersons, persons, tariffComponents } from '../db/schema.js';

/**
 * Registers the hooks that give every test its own database. The members are
 * read through the returned object, as they are replaced before each test.
 */
export function useTestApp() {
  let handle: DbHandle;
  let app: ReturnType<typeof createApp>;

  /** A further app on the same database, configured from `env`. */
  const build = (env: NodeJS.ProcessEnv = {}) =>
    createApp({ db: handle.db, config: loadConfig(env) });

  beforeEach(() => {
    handle = createDb(':memory:');
    runMigrations(handle);
    app = build();
  });

  afterEach(() => {
    if (handle.sqlite.open) handle.sqlite.close();
  });

  return {
    get handle() {
      return handle;
    },
    get db() {
      return handle.db;
    },
    get app() {
      return app;
    },
    build,
    /** A request carrying `body` as JSON. */
    json(method: string, path: string, body?: unknown) {
      return app.request(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    },
  };
}

export interface SeedInsuredOverrides {
  person?: Partial<typeof persons.$inferInsert>;
  contract?: Partial<typeof contracts.$inferInsert>;
  insured?: Partial<typeof insuredPersons.$inferInsert>;
  /** Merged into the one component of the cover. */
  cover?: Partial<typeof tariffComponents.$inferInsert>;
}

/** Adds a component to an insured person, by default a health insurance over 200 €. */
export function seedComponent(
  db: Database,
  insuredPersonId: string,
  cover: SeedInsuredOverrides['cover'] = {},
) {
  return db
    .insert(tariffComponents)
    .values({
      insured_person_id: insuredPersonId,
      kind: 'kranken',
      premiums: premium(200),
      ...cover,
    })
    .returning()
    .get().id;
}

/** Inserts a person holding a Vollversicherung that insures themselves. */
export function seedInsured(db: Database, overrides: SeedInsuredOverrides = {}) {
  const personId = db
    .insert(persons)
    .values({ name: MUSTERMANN_ERIKA.name, ...overrides.person })
    .returning()
    .get().id;
  const contractId = db
    .insert(contracts)
    .values({
      policyholder_id: personId,
      insurer_name: MUSTERMANN_INSURER,
      type: 'vollversicherung',
      start_date: '2024-01-01',
      ...overrides.contract,
    })
    .returning()
    .get().id;
  const insuredPersonId = db
    .insert(insuredPersons)
    .values({
      contract_id: contractId,
      person_id: personId,
      ...overrides.insured,
    })
    .returning()
    .get().id;
  const componentId = seedComponent(db, insuredPersonId, overrides.cover);
  return { personId, contractId, insuredPersonId, componentId };
}

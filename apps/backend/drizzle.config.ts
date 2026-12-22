// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from 'drizzle-kit';

import { loadConfig } from './src/config';

// Used by `drizzle-kit generate` (and `studio`). Runtime migration is applied
// programmatically via src/db/migrate.ts so the same code path is exercised by
// the integration tests.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dbCredentials: {
    url: loadConfig().databasePath,
  },
});

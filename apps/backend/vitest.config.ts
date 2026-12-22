// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { defineConfig, mergeConfig } from 'vitest/config';

import { nodeBase } from '../../vitest.shared.ts';

export default mergeConfig(
  nodeBase,
  defineConfig({
    test: {
      coverage: {
        // Bootstrap/entry code and CLI dev scripts have no meaningful unit
        // coverage (their core logic is exercised via the integration test).
        // schema.ts is a declarative Drizzle table definition — its correctness
        // (tables, FKs, defaults, JSON columns) is asserted by the integration
        // test, not by line coverage of its column-builder closures. src/test is
        // the tests' own setup code.
        exclude: [
          'src/index.ts',
          'src/db/migrate.ts',
          'src/db/seed.ts',
          'src/db/schema.ts',
          'src/test/**',
        ],
      },
    },
  }),
);

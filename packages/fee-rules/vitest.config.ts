// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/**/*.test.ts'],
      // The domain-critical GOÄ/GOZ/GOT parser is pure and deterministic and
      // must stay well covered (docs/architecture.md §8.2).
      thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
    },
  },
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Vitest settings shared by the workspace packages. Each package merges its own
// includes, excludes and threshold deltas on top with `mergeConfig`, which
// concatenates arrays and overrides scalars.
//
// Only `vitest` may be imported here: the file resolves modules from the
// repository root, where the packages' own dev dependencies are not installed.
// Plugins are therefore passed in by the caller.
import { fileURLToPath } from 'node:url';

import { defineConfig, mergeConfig, type ViteUserConfig } from 'vitest/config';

/** Common to every package: globals, the v8 coverage report and an 80 % floor. */
export const base = defineConfig({
  test: {
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: ['src/**/*.d.ts'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});

/** A pure TypeScript package tested under Node. */
export const nodeBase = mergeConfig(
  base,
  defineConfig({
    test: {
      environment: 'node',
      include: ['src/**/*.{test,spec}.ts'],
      coverage: { include: ['src/**/*.ts'] },
    },
  }),
);

/**
 * A SvelteKit app tested under jsdom. Pass `import.meta.url` of the app's config
 * and `[sveltekit(kitConfig), svelteTesting()]`: the SvelteKit plugin gives
 * tests the same `#lib`, `$app/*` and `$env/*` module resolution as the app, so
 * components can be imported exactly as they are at runtime.
 */
export function svelteKitBase(importMetaUrl: string, plugins: ViteUserConfig['plugins']) {
  return mergeConfig(
    base,
    defineConfig({
      plugins,
      resolve: {
        alias: {
          // The PWA register hook is a virtual module that only exists when
          // @vite-pwa/sveltekit runs (build/dev); point it at an inert stub so
          // components that register the service worker stay unit-testable.
          'virtual:pwa-register/svelte': fileURLToPath(
            new URL('./src/lib/pwa/register-stub.ts', importMetaUrl),
          ),
        },
      },
      test: {
        environment: 'jsdom',
        setupFiles: ['./vitest-setup.ts'],
        include: ['src/**/*.{test,spec}.{ts,svelte.ts}'],
        coverage: { include: ['src/**/*.{ts,svelte}'] },
      },
    }),
  );
}

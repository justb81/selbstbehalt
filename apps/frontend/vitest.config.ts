// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig, mergeConfig } from 'vitest/config';

import { svelteKitBase } from '../../vitest.shared.ts';
import kitConfig from './kit.config.js';

export default mergeConfig(
  svelteKitBase(import.meta.url, [sveltekit(kitConfig), svelteTesting()]),
  defineConfig({
    test: {
      coverage: {
        // Generated declarations and per-route load config (a one-line constant)
        // carry no meaningful unit coverage. Route page components (.svelte files
        // directly under src/routes/) are integration points covered by the
        // Playwright E2E suite, not unit tests.
        exclude: [
          'src/routes/**/+layout.ts',
          'src/routes/**/*.svelte',
          // shadcn-svelte generated components are vendored UI primitives;
          // they are not authored here and do not need unit-test coverage.
          'src/lib/components/ui/**',
          // Fakes used only by tests.
          'src/lib/offline/test-helpers.ts',
        ],
        thresholds: {
          // Branch coverage on compiled Svelte components is inherently noisy
          // (reactive template effects count as uncovered branches), so the
          // global branch floor is modest. Pure-TS domain code is gated strictly
          // below.
          branches: 50,
          // The domain-critical helpers (Erstattung, Günstigerprüfung; see
          // docs/architecture.md §8.4/§8.5) live under lib/utils and must stay well covered.
          'src/lib/utils/**': {
            statements: 90,
            branches: 90,
            functions: 90,
            lines: 90,
          },
        },
      },
    },
  }),
);

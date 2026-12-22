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
        // Generated declarations and route page components (a thin integration
        // point, mostly wiring @selbstbehalt/medic-invoice-check together) carry
        // no meaningful unit coverage on their own. service-worker.ts is a thin
        // wiring layer over the well-tested lib/pwa/strategies.ts (see its own
        // header comment) and only runs in a real SW context — exercised by the
        // Playwright PWA checks (e2e/pwa.spec.ts), not unit tests.
        exclude: ['src/routes/**/+layout.ts', 'src/routes/**/*.svelte', 'src/service-worker.ts'],
        thresholds: {
          branches: 70,
        },
      },
    },
  }),
);

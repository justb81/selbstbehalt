// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { defineConfig, devices } from '@playwright/test';

import { definePlaywrightConfig } from '../../e2e/playwright.base';

export default defineConfig(
  definePlaywrightConfig({
    devPort: 5273,
    previewPort: 4273,
    device: devices['Desktop Chrome'],
    projects: ({ devUrl, previewUrl, chrome }) => [
      // Most specs run against the Vite dev server, which is faster to start.
      {
        name: 'chromium',
        testIgnore: '**/pwa.spec.ts',
        use: { ...chrome, baseURL: devUrl },
      },
      // The PWA checks need a real build: the service worker is only emitted and
      // active in a production build (devOptions.enabled is false), so they run
      // against `vite preview` of the built output (mirrors apps/frontend).
      {
        name: 'pwa',
        testMatch: '**/pwa.spec.ts',
        use: { ...chrome, baseURL: previewUrl },
      },
    ],
  }),
);

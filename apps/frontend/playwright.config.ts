// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { defineConfig, devices } from '@playwright/test';

import { definePlaywrightConfig } from '../../e2e/playwright.base';

export default defineConfig(
  definePlaywrightConfig({
    devPort: 5173,
    previewPort: 4173,
    device: devices['Desktop Chrome'],
    projects: ({ devUrl, previewUrl, chrome }) => [
      // Most specs run against the Vite dev server, which exposes the dev-only
      // test hooks they rely on (e.g. the scan flow's `__selbstbehaltStubScan`).
      {
        name: 'chromium',
        testIgnore: ['**/pwa.spec.ts', '**/csp.spec.ts', '**/integration/**'],
        use: { ...chrome, baseURL: devUrl },
      },
      // Integration profile (issue #378): the same dev server, but the specs under
      // e2e/integration/ talk to a **real** backend instead of `page.route()` mocks.
      // Each Playwright worker spawns its own `apps/backend` process against an
      // in-memory SQLite with the real migrations, and the browser is pointed at it
      // through the app's own `settings.apiUrl` — see e2e/integration/backend.ts for
      // why that beats a single backend in `webServer`.
      {
        name: 'integration',
        testMatch: ['**/integration/**/*.spec.ts'],
        use: { ...chrome, baseURL: devUrl },
      },
      // The PWA checks need a real build: the service worker is only emitted and
      // active in a production build (devOptions.enabled is false), so they run
      // against `vite preview` of the built output (issue #27). csp.spec.ts is
      // grouped here too — not because it needs `vite preview` (it doesn't use
      // `page` at all), but because it needs `build/` to exist, which this
      // project's `test:e2e` step (`vite build && playwright test`) guarantees.
      {
        name: 'pwa',
        testMatch: ['**/pwa.spec.ts', '**/csp.spec.ts'],
        use: { ...chrome, baseURL: previewUrl },
      },
    ],
  }),
);

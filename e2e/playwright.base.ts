// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Playwright settings shared by the apps: browser, reporter, retries and the two
// web servers (`vite dev` and `vite preview`). Paths in the result resolve
// against the importing app's config file.
//
// Nothing is imported from @playwright/test: this file resolves modules from the
// repository root, where the apps' dev dependencies are not installed. The app
// passes the device descriptor in and wraps the result in `defineConfig`.

interface Options<Device, Project> {
  devPort: number;
  previewPort: number;
  /** `devices['Desktop Chrome']` */
  device: Device;
  projects: (context: {
    devUrl: string;
    previewUrl: string;
    chrome: Device & { launchOptions: { executablePath: string | undefined } };
  }) => Project[];
}

export function definePlaywrightConfig<Device, Project>({
  devPort,
  previewPort,
  device,
  projects,
}: Options<Device, Project>) {
  const devUrl = `http://localhost:${devPort}`;
  const previewUrl = `http://localhost:${previewPort}`;
  const isCI = !!process.env.CI;

  // Optional escape hatch for environments that ship a Chromium whose build does
  // not match the pinned Playwright (e.g. sandboxes with a preinstalled browser).
  // Unset in CI, which installs the matching browser via `playwright install`.
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;
  const chrome = { ...device, launchOptions: { executablePath } };

  const reporter: 'list' | [['list'], ['html', { open: 'never' }]] = isCI
    ? [['list'], ['html', { open: 'never' }]]
    : 'list';

  return {
    testDir: './e2e',
    fullyParallel: true,
    forbidOnly: isCI,
    retries: isCI ? 2 : 0,
    reporter,
    use: {
      trace: 'on-first-retry' as const,
    },
    projects: projects({ devUrl, previewUrl, chrome }),
    // The production build is done once by the `test:e2e` script *before* Playwright
    // starts these servers — not inside a webServer command — so the build never
    // races the dev server's `svelte-kit sync`. `vite preview` then just serves the
    // pre-built `build/` output (it does not sync), and `vite dev` syncs only its
    // own `.svelte-kit/` artifacts, so the two run concurrently without clashing.
    webServer: [
      {
        command: `pnpm run dev --port ${devPort} --strictPort`,
        url: devUrl,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
      {
        command: `pnpm run preview --port ${previewPort} --strictPort`,
        url: previewUrl,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
    ],
  };
}

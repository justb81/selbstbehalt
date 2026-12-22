// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import tailwindcss from '@tailwindcss/vite';
import kitConfig from './kit.config.js';
import { withPwa } from '@vite-pwa/sveltekit';
import { defineConfig } from 'vite';

export default defineConfig({
  // The fee tables are imported with `with { type: 'json' }`, which Node needs in
  // the backend. The dev server serves JSON as JavaScript but keeps the attribute,
  // so the browser rejects the module; pre-bundling turns the tables into chunks.
  optimizeDeps: {
    include: ['@selbstbehalt/medic-invoice-check > @selbstbehalt/fee-rules'],
  },
  // Mirror the production nginx setup (apps/frontend/nginx.conf) in local dev: proxy
  // /api to the backend so the app talks to a single same-origin endpoint. The
  // API client therefore needs no PUBLIC_API_URL during `vite dev` — it just
  // calls `/api/...` on the dev server. Override the target with API_PROXY_TARGET
  // if the backend runs elsewhere.
  server: {
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    tailwindcss(),
    // PWA layer (docs/architecture.md §8.6, issue #27). `injectManifest` lets us ship a
    // hand-written service worker (src/service-worker.ts) that implements the
    // three caching strategies from §8.6 — Workbox is not pulled into the SW
    // runtime, only the precache manifest (`self.__WB_MANIFEST`) is injected, so
    // nothing is fetched from a CDN at runtime (CLAUDE.md privacy constraint).
    //
    // `workbox-window` stays a devDependency even though nothing imports it
    // (issue #444): vite-plugin-pwa injects `ssr.noExternal: ['workbox-window']`,
    // and SvelteKit's service-worker build silently produces no output if the
    // package cannot be resolved from this app — the build then fails with
    // "The 'swSrc' file can't be read". `workbox-build` needs no such entry.
    withPwa(kitConfig, {
      strategies: 'buildSW',
      // The largest precached asset is the GOÄ table chunk; raise the limit so
      // it is not silently dropped from the precache.
      maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      // Source (TypeScript) and emitted worker; SvelteKit 3 serves it at /service-worker.js.
      filename: 'service-worker.js',
      // `prompt`: a new worker waits until the user accepts the reload hint
      // (handled by PwaStatus) instead of silently swapping the app.
      registerType: 'prompt',
      // We register the worker ourselves via #lib/pwa/register so the update
      // flow is driven from a Svelte store.
      injectRegister: null,
      manifest: {
        name: 'PKV Manager',
        short_name: 'PKV',
        description: 'Private Krankenversicherung selbst verwalten',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2563eb',
        lang: 'de-DE',
        categories: ['health', 'finance'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        // Web Share Target (issue #158): "/share-target" is never rendered by
        // SvelteKit — it exists only so the service worker (src/service-worker.ts)
        // can intercept the POST, extract the shared PDF, and redirect to
        // /invoices/new?share=<id> for pickup (see lib/pwa/share-target.ts).
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            files: [{ name: 'pdf', accept: ['application/pdf'] }],
          },
        },
      },
      buildSW: {
        swSrc: 'src/service-worker.ts',
        // SPA without prerendered pages: the plugin's default `prerendered/**` glob matches nothing.
        globStrict: false,
        // App shell + bundled data (the GOÄ/GOZ/GOT tables are imported into the
        // JS bundle). The OCR models (~50–100 MB, issue #27) are deliberately
        // excluded from the precache and cached on first use instead.
        globPatterns: ['**/*.{js,mjs,css,html,svg,ico,png,webp,woff,woff2,json}'],
        globIgnores: ['**/models/**'],
      },
      // adapter-static emits an SPA fallback (index.html); tell the plugin so it
      // precaches that entry document and navigations resolve offline.
      kit: {
        adapterFallback: 'index.html',
        spa: true,
      },
      devOptions: {
        // Keep the SW out of `vite dev` so HMR is not shadowed by the cache; it
        // is exercised by `vite preview`/production builds and the E2E check.
        enabled: false,
        type: 'module',
      },
    }),
  ],
});

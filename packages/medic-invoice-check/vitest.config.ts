// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig, mergeConfig } from 'vitest/config';

import { base } from '../../vitest.shared.ts';

// Standalone Svelte component testing (no SvelteKit): the vite-plugin-svelte
// `svelte()` plugin compiles components, and svelteTesting() wires up the
// browser resolve conditions + auto-cleanup that @testing-library/svelte needs.
export default mergeConfig(
  base,
  defineConfig({
    plugins: [svelte(), svelteTesting()],
    test: {
      environment: 'jsdom',
      setupFiles: ['./vitest-setup.ts'],
      include: ['src/**/*.{test,spec}.ts'],
      coverage: {
        include: ['src/**/*.{ts,svelte}'],
        exclude: [
          'src/lib/index.ts',
          // Test-only harness for InvoiceReview.
          'src/lib/components/InvoiceReviewTestHarness.svelte',
          // Fixtures used only by tests.
          'src/lib/test-utils/**',
        ],
        thresholds: {
          functions: 70,
          // Branch coverage is modest globally: compiled Svelte components and the
          // OCR worker/engine seam carry branches that only fire in a real
          // browser/WebGPU context (mirrors apps/frontend's low global branch floor).
          branches: 60,
          // The capture-quality metrics and their thresholds (issues #279/#281)
          // are pure and deterministic, and they decide whether a scan is
          // worth running at all — same bar as @selbstbehalt/fee-rules.
          'src/lib/ocr/preprocess.ts': {
            statements: 90,
            // Every pixel loop here indexes defensively (`src[i] ?? 0`), and a
            // well-formed ImageData never takes the fallback side. Chasing those
            // branches would mean feeding the metrics deliberately malformed
            // buffers — coverage of the guard, not of any real behaviour.
            branches: 60,
            functions: 90,
            lines: 90,
          },
          'src/lib/ocr/quality.ts': {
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

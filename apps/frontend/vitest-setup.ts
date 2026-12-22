// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Registers @testing-library/jest-dom matchers (e.g. toBeInTheDocument) with Vitest.
import '@testing-library/jest-dom/vitest';
import { stubMatchMedia, stubPointerCaptureAndScroll } from '@selbstbehalt/ui/test/jsdom-stubs';
import { afterAll, afterEach } from 'vitest';

// bits-ui's Dialog/AlertDialog lock body scroll while open by setting inline
// styles (padding-right, overflow, pointer-events: none) on <body>. The lock
// is released via presence/exit-animation detection, which waits for a real
// `transitionend`/animation frame that JSDOM never fires — so a dialog closed
// at the end of one test can leave the next test's page unclickable. Reset it
// unconditionally after every test.
afterEach(() => {
  document.body.removeAttribute('style');
});

// The same scroll lock also schedules its cleanup on a 24 ms timer, so that a
// dialog destroyed and recreated in the same tick does not lose the lock
// (huntabyte/bits-ui#1639). Nothing cancels that timer when a test file ends:
// if the last dialog closes within 24 ms of the file finishing, the callback
// runs after Vitest has torn down the jsdom environment, reaches for
// `document.body` and throws
//
//     ReferenceError: document is not defined
//
// as an uncaught exception. Vitest then fails the run with a non-zero exit even
// though every test passed, and it blames whichever test file happened to be
// running when the timer fired — so the reported origin moves between runs.
//
// Waiting out the window once per file (not per test, which would cost far more)
// lets the callback run while jsdom is still alive.
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 32));
});

stubMatchMedia();
stubPointerCaptureAndScroll();

// JSDOM does not implement ResizeObserver; LayerChart's <Chart> container measures
// itself with one to size the SVG, so chart component tests (issue #28) would throw
// on mount without this stub.
if (typeof window !== 'undefined' && !window.ResizeObserver) {
  window.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Node.js v26 defines globalThis.localStorage as a configurable getter that returns
// undefined when --localstorage-file is not provided. In vitest's jsdom environment,
// globalThis IS the jsdom window, so jsdom cannot override this getter via assignment.
// Replace it with a working in-memory Storage so any code (including settings.ts) that
// checks `typeof localStorage` at module-init time sees a usable object.
{
  const lsDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  if (lsDesc?.get && typeof localStorage === 'undefined') {
    const store: Record<string, string> = {};
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: {
        getItem: (key: string) => store[key] ?? null,
        setItem: (key: string, value: string) => {
          store[key] = String(value);
        },
        removeItem: (key: string) => {
          delete store[key];
        },
        clear: () => {
          for (const key of Object.keys(store)) delete store[key];
        },
        get length() {
          return Object.keys(store).length;
        },
        key: (index: number) => Object.keys(store)[index] ?? null,
      } satisfies Storage,
    });
  }
}

// Same Node.js v26 vs. jsdom conflict as above, for sessionStorage (used by
// lib/pwa/install.ts to remember an install-prompt dismissal for the session).
{
  const ssDesc = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  if (ssDesc?.get && typeof sessionStorage === 'undefined') {
    const store: Record<string, string> = {};
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: {
        getItem: (key: string) => store[key] ?? null,
        setItem: (key: string, value: string) => {
          store[key] = String(value);
        },
        removeItem: (key: string) => {
          delete store[key];
        },
        clear: () => {
          for (const key of Object.keys(store)) delete store[key];
        },
        get length() {
          return Object.keys(store).length;
        },
        key: (index: number) => Object.keys(store)[index] ?? null,
      } satisfies Storage,
    });
  }
}

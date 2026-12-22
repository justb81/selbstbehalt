// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Browser APIs JSDOM lacks and the bits-ui primitives of this package call.
// Imported by the Vitest setup files of the consuming packages.

/**
 * JSDOM does not implement the Pointer Capture API or Element.scrollIntoView; bits-ui
 * primitives (e.g. Select, HoverCard) call these from pointer/keyboard handlers, so
 * without stubs a user-event click on a trigger throws mid-handler and the popover
 * never opens in component tests.
 */
export function stubPointerCaptureAndScroll(): void {
  if (typeof window === 'undefined') return;
  const proto = window.HTMLElement.prototype;
  if (!proto.hasPointerCapture) {
    proto.hasPointerCapture = () => false;
  }
  if (!proto.setPointerCapture) {
    proto.setPointerCapture = () => {};
  }
  if (!proto.releasePointerCapture) {
    proto.releasePointerCapture = () => {};
  }
  if (!proto.scrollIntoView) {
    proto.scrollIntoView = () => {};
  }
}

/**
 * JSDOM does not implement window.matchMedia; some bits-ui primitives and
 * svelte-sonner's Toaster read it in an effect, so component tests would blow up
 * with "window.matchMedia is not a function".
 */
export function stubMatchMedia(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia === 'function') return;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

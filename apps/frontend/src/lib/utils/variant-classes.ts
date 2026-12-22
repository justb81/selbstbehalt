// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Tailwind class add-ons for the shadcn `Button` and `Badge` variants. The
// vendored components are maintained by the shadcn-svelte CLI and must not be
// patched (CLAUDE.md / issue #438), so a recurring look that shadcn has no
// variant for lives here instead of being copy-pasted per call site.

/**
 * A destructive action rendered as an outline button: `variant="outline"` plus
 * these classes. Used for the "Löschen" buttons on the contract and person
 * detail pages, where a filled `variant="destructive"` would shout too loudly
 * next to the neutral page actions.
 */
export const destructiveOutlineClass =
  'border-destructive text-destructive hover:bg-destructive/10';

/** Status colours for an `outline` badge. */
export const badgeTintClass = {
  blue: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-300',
  green:
    'border-green-300 bg-green-50 text-green-700 dark:border-green-700 dark:bg-green-950 dark:text-green-300',
  amber:
    'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300',
} as const;

/**
 * The bar with the main button of a page: on a phone it stays in reach of the thumb,
 * above the bottom navigation and its raised button; from `sm` it is an ordinary row.
 */
export const stickyActionsClass =
  'sticky bottom-16 z-10 bg-background/95 pt-1 pb-5 sm:static sm:bg-transparent sm:p-0';

/** The full-width row that opens a folded card (`CollapsibleTrigger`). */
export const foldTriggerClass =
  'group flex min-h-13 w-full items-center justify-between gap-3 px-4 py-3 text-left text-base font-semibold hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset';

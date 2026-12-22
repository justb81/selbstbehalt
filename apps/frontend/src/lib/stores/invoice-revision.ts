// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { writable } from 'svelte/store';

/**
 * Counts the changes made on the invoice page. The list beside it (or behind it, on a
 * phone) reloads when the number has moved on since it was loaded.
 */
export const invoiceRevision = writable(0);

/** Call after an invoice was changed or deleted. */
export function markInvoicesChanged(): void {
  invoiceRevision.update((n) => n + 1);
}

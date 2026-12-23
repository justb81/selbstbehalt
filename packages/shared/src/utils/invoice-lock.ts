// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The edit lock of an invoice (docs/architecture.md §6.2): once money has moved, whatever
// amounts and decisions are calculated from must not change underneath them.

import type { InvoiceStatus, InvoiceUpdatePayload } from '../schemas/invoice.js';

/** Whether the invoice is paid or submitted and therefore locked. */
export function isInvoiceLocked(status: Pick<InvoiceStatus, 'payment' | 'submission'>): boolean {
  return status.payment === 'bezahlt' || status.submission !== 'nicht_eingereicht';
}

/**
 * The texts that stay editable on a locked invoice. No calculation reads them, and a
 * misread provider name is often noticed only after paying.
 */
const ALWAYS_EDITABLE = [
  'provider_name',
  'rename_provider',
  'notes',
] as const satisfies readonly (keyof InvoiceUpdatePayload)[];

/** Whether a change touches only what the lock leaves open. */
export function isAllowedOnLockedInvoice(changes: InvoiceUpdatePayload): boolean {
  return Object.keys(changes).every((field) =>
    (ALWAYS_EDITABLE as readonly string[]).includes(field),
  );
}

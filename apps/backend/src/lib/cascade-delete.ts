// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Persons, contracts and insured persons take their invoices with them (FK ON DELETE
// CASCADE). SQLite does not clean up in the other direction: the practices and billing
// services only those invoices named would stay behind, and with them who treated someone.

import type { Database } from '../db/client.js';
import { invoices, type contracts, type insuredPersons, type persons } from '../db/schema.js';
import { removeBillingServiceIfUnused } from './billing-services.js';
import { deleteOr404 } from './db-helpers.js';
import { removeIfUnused } from './providers.js';

/** {@link deleteOr404} for a row whose invoices go with it. */
export function deleteWithInvoices(
  db: Database,
  table: typeof persons | typeof contracts | typeof insuredPersons,
  id: string,
  message: string,
): null {
  return db.transaction((tx) => {
    // Only what had an invoice can lose its last one: a practice entered ahead stays.
    const { provider_id, billing_service_id } = invoices;
    const inUse = tx.selectDistinct({ provider_id, billing_service_id }).from(invoices).all();
    const body = deleteOr404(tx, table, id, message);
    for (const used of inUse) {
      if (used.provider_id) removeIfUnused(tx, used.provider_id);
      if (used.billing_service_id) removeBillingServiceIfUnused(tx, used.billing_service_id);
    }
    return body;
  });
}

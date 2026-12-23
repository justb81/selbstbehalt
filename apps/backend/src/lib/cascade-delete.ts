// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Persons, contracts and insured persons take their invoices with them (FK ON DELETE
// CASCADE). SQLite does not clean up in the other direction: the practices and billing
// services only those invoices named would stay behind, and with them who treated someone.

import type { Database } from '../db/client.js';
import { billingServices, contracts, insuredPersons, persons, providers } from '../db/schema.js';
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
    const body = deleteOr404(tx, table, id, message);
    for (const row of tx.select({ id: providers.id }).from(providers).all()) {
      removeIfUnused(tx, row.id);
    }
    for (const row of tx.select({ id: billingServices.id }).from(billingServices).all()) {
      removeBillingServiceIfUnused(tx, row.id);
    }
    return body;
  });
}

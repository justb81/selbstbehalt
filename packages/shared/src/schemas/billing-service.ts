// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

import { auditFields, uuid } from '../common.js';

/** Account holder of a transfer; a GiroCode has room for 70 characters. */
export const payeeNameSchema = z
  .string()
  .trim()
  .min(1, 'Name darf nicht leer sein')
  .max(70, 'Empfänger ist zu lang (70 Zeichen)');

const fields = z.object({
  name: payeeNameSchema,
  phone: z.string().nullish(),
  /** Where it offers its invoices; opened as a link, hence nothing but http(s). */
  portal_url: z
    .url({
      protocol: /^https?$/,
      // Browsers take „https://kein portal" for an address as well.
      hostname: z.regexes.domain,
      error: 'Muss eine gültige Internetadresse sein',
    })
    .nullish(),
  notes: z.string().nullish(),
});

/**
 * A billing service as returned by the API (§5.5 `billing_services`). There is no payload
 * to create one: it comes into being with an invoice that is to be paid to it.
 */
export const billingServiceSchema = fields.extend({
  ...auditFields,
  /** Number of invoices linked to it. */
  invoice_count: z.number().int().nonnegative(),
});

/** Partial update. A new name is taken over by its invoices. */
export const billingServiceUpdateSchema = fields.partial().strict();

/** Hands everything of a billing service over to the one in the path, then deletes it. */
export const billingServiceMergeSchema = z.object({ source_id: uuid }).strict();

export type BillingService = z.infer<typeof billingServiceSchema>;
export type BillingServiceUpdate = z.infer<typeof billingServiceUpdateSchema>;

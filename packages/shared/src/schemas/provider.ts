// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

import { auditFields, uuid } from '../common.js';
import { providerTypeSchema } from '../enums.js';

const providerName = z.string().trim().min(1, 'Name darf nicht leer sein');

/**
 * Payload for creating a practice by hand. Usually nobody does: saving an invoice with a
 * name the app does not know yet creates its practice (§5.5).
 */
export const providerCreateSchema = z
  .object({
    name: providerName,
    /** Preset for the next invoice; what an invoice is billed as stays on the invoice. */
    provider_type: providerTypeSchema.nullish(),
    phone: z.string().nullish(),
    email: z.email('Muss eine gültige E-Mail-Adresse sein').nullish(),
    notes: z.string().nullish(),
  })
  .strict();

/** A persisted practice as returned by the API (§5.5 `providers`). */
export const providerSchema = providerCreateSchema.extend({
  ...auditFields,
  /** Other spellings its invoices are recognised by, as they were read. */
  aliases: z.array(z.string()),
  /** Number of invoices linked to it. */
  invoice_count: z.number().int().nonnegative(),
});

/** Partial update. A new name is taken over by its invoices; `aliases` replaces the list. */
export const providerUpdateSchema = providerCreateSchema
  .extend({ aliases: z.array(providerName) })
  .partial();

/** Hands everything of a practice over to the one in the path, then deletes it. */
export const providerMergeSchema = z.object({ source_id: uuid }).strict();

export type ProviderCreate = z.infer<typeof providerCreateSchema>;
export type Provider = z.infer<typeof providerSchema>;
export type ProviderUpdate = z.infer<typeof providerUpdateSchema>;

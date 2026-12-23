// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Tarifbausteine (§5.5 `tariff_components`): what an insured person's cover on one
// contract consists of. Premium, Selbstbehalt and benefits belong to the component; the
// premium refund stays with the insured person, because one streak covers them all.

import { z } from 'zod';

import { auditFields, isoDate, money, uuid } from '../common.js';
import { tariffComponentKindSchema } from '../enums.js';
import { includedBenefitsSchema } from './included-benefits.js';

/** A monthly premium and the day from which it applies, until the next entry. */
export const premiumEntrySchema = z
  .object({
    valid_from: isoDate,
    monthly_premium: money,
  })
  .strict();

/** The premium history, oldest first. Never empty: a component costs something, even if 0 €. */
export const premiumHistorySchema = z
  .array(premiumEntrySchema)
  .min(1, 'Mindestens ein Beitrag ist nötig')
  .refine((entries) => new Set(entries.map((e) => e.valid_from)).size === entries.length, {
    message: 'Für denselben Tag gibt es schon einen Beitrag',
  })
  .overwrite((entries) => entries.toSorted((a, b) => a.valid_from.localeCompare(b.valid_from)));

export const tariffComponentCreateSchema = z
  .object({
    kind: tariffComponentKindSchema,
    tariff_name: z.string().nullish(),
    // NOT NULL in the DB with these defaults, so both can be left out.
    /** Yearly Selbstbehalt of this component alone; 0 = none. */
    self_retention: money.optional(),
    /** Whether its premium counts for a refund stated in monthly premiums. */
    bre_relevant: z.boolean().optional(),
    /** Only for a component added later than the cover itself (`insured_persons.start_date`). */
    start_date: isoDate.nullish(),
    included_benefits: includedBenefitsSchema.nullish(),
    premiums: premiumHistorySchema,
  })
  .strict();

export const tariffComponentSchema = tariffComponentCreateSchema.extend({
  ...auditFields,
  insured_person_id: uuid,
  self_retention: money,
  bre_relevant: z.boolean(),
});

export const tariffComponentUpdateSchema = tariffComponentCreateSchema.partial();

/** The yearly letter of the insurer: new premiums of one contract from one day on. */
export const contractPremiumsSchema = z
  .object({
    valid_from: isoDate,
    premiums: z
      .array(z.object({ component_id: uuid, monthly_premium: money }).strict())
      .min(1, 'Mindestens ein Beitrag ist nötig'),
  })
  .strict();

export type PremiumEntry = z.infer<typeof premiumEntrySchema>;
export type TariffComponent = z.infer<typeof tariffComponentSchema>;
export type TariffComponentCreate = z.infer<typeof tariffComponentCreateSchema>;
export type TariffComponentUpdate = z.infer<typeof tariffComponentUpdateSchema>;
export type ContractPremiums = z.infer<typeof contractPremiumsSchema>;

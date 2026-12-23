// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

import { auditFields, isoDate, money, uuid } from '../common.js';
import { tariffComponentCreateSchema, tariffComponentSchema } from './tariff-component.js';

/**
 * One tier of a premium-refund (Beitragsrückerstattung) ladder: stay
 * claim-free for `claim_free_years` calendar years and you earn either
 * `bre_years × pct_of_premium / 100` monthly premiums back (percentage mode)
 * or a `fixed_amount_eur` (fixed-amount mode). Exactly one mode must be set.
 */
export const breLevelSchema = z
  .object({
    claim_free_years: z.number().int().nonnegative(),
    // Percentage mode: bre_years × monthly_premium × pct_of_premium / 100
    bre_years: z.number().nonnegative().optional(),
    pct_of_premium: z.number().min(0).max(100).optional(),
    // Fixed-amount mode: exact EUR refund regardless of premium
    fixed_amount_eur: money.optional(),
  })
  .strict()
  .refine(
    (d) =>
      d.fixed_amount_eur !== undefined ||
      (d.pct_of_premium !== undefined && d.bre_years !== undefined),
    { message: 'Either fixed_amount_eur or (bre_years + pct_of_premium) is required.' },
  );

/** Structured `insured_persons.bre_structure` (stored as JSON TEXT). */
export const breStructureSchema = z
  .object({
    type: z.literal('staffel'),
    levels: z.array(breLevelSchema).min(1, 'Mindestens eine Staffel-Stufe erforderlich'),
    current_streak_start: isoDate.nullish(),
  })
  .strict();

/**
 * A versicherte Person on a contract — the link between `persons` and
 * `contracts` that carries the individual cover (§5.5 `insured_persons`). Each
 * one has its own Krankenversichertennummer (`kvnr`), BRE structure and Tarifbausteine,
 * at least one, which hold premium, Selbstbehalt and benefits.
 */
export const insuredPersonCreateSchema = z
  .object({
    contract_id: uuid,
    person_id: uuid,
    kvnr: z.string().nullish(),
    bre_structure: breStructureSchema.nullish(),
    start_date: isoDate.nullish(),
    end_date: isoDate.nullish(),
    notes: z.string().nullish(),
    components: z.array(tariffComponentCreateSchema).min(1, 'Mindestens ein Baustein ist nötig'),
  })
  .strict();

export const insuredPersonSchema = insuredPersonCreateSchema.extend({
  ...auditFields,
  /** In the order of `compareComponents`: the first one is the main component. */
  components: z.array(tariffComponentSchema).min(1),
  // Read-only display name joined from `persons` (§5.4): the versicherte Person
  // is a person first, so every view that names her can say who she is instead
  // of falling back to the KVNR (#358). Never accepted on write — the
  // name lives in `persons` and is edited there.
  person_name: z.string(),
});

/** Components have endpoints of their own, so that one change cannot undo another. */
export const insuredPersonUpdateSchema = insuredPersonCreateSchema
  .omit({ components: true })
  .partial();

export type BRELevel = z.infer<typeof breLevelSchema>;
export type BREStructure = z.infer<typeof breStructureSchema>;
export type InsuredPersonCreate = z.infer<typeof insuredPersonCreateSchema>;
export type InsuredPerson = z.infer<typeof insuredPersonSchema>;
export type InsuredPersonUpdate = z.infer<typeof insuredPersonUpdateSchema>;

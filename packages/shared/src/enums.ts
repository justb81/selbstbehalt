// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Central enumerations shared across the data model. Each `*Values` tuple is the
// single source of truth: the Zod schemas below derive their `z.enum(...)` from
// it, the Drizzle schema reuses the same tuples for its `text(...).$type<>()`
// columns, and the inferred TS unions flow out to backend and frontend alike.

import { z } from 'zod';

/** Kind of insurance contract (`contracts.type`). */
export const contractTypeValues = ['vollversicherung', 'zusatztarif', 'beihilfe'] as const;
export const contractTypeSchema = z.enum(contractTypeValues);
export type ContractType = z.infer<typeof contractTypeSchema>;

/**
 * What a Tarifbaustein insures (`tariff_components.kind`). The order is the one they are
 * listed in: the first component of a person is the main one.
 */
export const tariffComponentKindValues = [
  'kranken',
  'ambulant',
  'stationaer',
  'zahn',
  'pflege',
  'ausland',
  'tagegeld',
  'sonstiges',
] as const;
export const tariffComponentKindSchema = z.enum(tariffComponentKindValues);
export type TariffComponentKind = z.infer<typeof tariffComponentKindSchema>;

/**
 * Kind of healthcare provider that issued an invoice (`invoices.provider_type`).
 *
 * Beyond the treating providers this covers the two dispensing ones, because their
 * receipts fall into different tariff areas: `apotheke` (Arzneimittel → `ambulant`)
 * and `sanitaetshaus` (Hilfsmittel → `hilfsmittel`). See
 * {@link defaultBenefitCategoryForProvider}.
 */
export const providerTypeValues = [
  'arzt',
  'zahnarzt',
  'kieferorthopaede',
  'krankenhaus',
  'apotheke',
  'sanitaetshaus',
  'sonstiges',
] as const;
export const providerTypeSchema = z.enum(providerTypeValues);
export type ProviderType = z.infer<typeof providerTypeSchema>;

/**
 * The invoice lifecycle is modelled as **four independent tracks** rather than one
 * linear status, because asking the practice, paying it and submitting to the insurer
 * run in parallel (the reimbursement often arrives before the invoice is paid). The current
 * state per track is **derived** from the append-only `invoice_status_events` log
 * (latest event per track, the `invoice_current_status` view); these tuples are only the
 * value *vocabulary* — there is no denormalised status column on `invoices`.
 *
 * - **`review`** — Anlage/Prüfung gate. In the Günstigerprüfung only `neu` is ignored.
 * - **`clarification`** — Rückfrage bei der Praxis zu auffälligen Positionen. `in_klärung`
 *   means asked, answer outstanding; the asking day is the `changed_at` of that event.
 *   `geklärt` = corrected invoice or accepted explanation, `strittig` = the practice changes
 *   nothing and the finding stands. Informative only: it locks neither payment nor submission.
 * - **`payment`** — Bezahlung an den Arzt. Independent of submission; the payment date
 *   is the `changed_at` of the `bezahlt` event. "Selbst zahlen" = `bezahlt` payment with
 *   the submission track left at `nicht_eingereicht`.
 * - **`submission`** — Einreichung/Erstattung beim Versicherer. Rejection (Ablehnung) is
 *   `erstattet` with `refund_amount = 0` per position.
 *
 * `payment` and `submission` may only leave their ground state once `review = 'geprüft'`.
 */
export const reviewStatusValues = ['neu', 'geprüft'] as const;
export const reviewStatusSchema = z.enum(reviewStatusValues);
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;

export const clarificationStatusValues = [
  'keine_rückfrage',
  'in_klärung',
  'geklärt',
  'strittig',
] as const;
export const clarificationStatusSchema = z.enum(clarificationStatusValues);
export type ClarificationStatus = z.infer<typeof clarificationStatusSchema>;

export const paymentStatusValues = ['offen', 'bezahlt'] as const;
export const paymentStatusSchema = z.enum(paymentStatusValues);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export const submissionStatusValues = ['nicht_eingereicht', 'eingereicht', 'erstattet'] as const;
export const submissionStatusSchema = z.enum(submissionStatusValues);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

/** The four lifecycle tracks (`invoice_status_events.track`). */
export const statusTrackValues = ['review', 'clarification', 'payment', 'submission'] as const;
export const statusTrackSchema = z.enum(statusTrackValues);
export type StatusTrack = z.infer<typeof statusTrackSchema>;

/**
 * Any value that can appear as an `invoice_status_events.status` (across all tracks).
 * All values are globally unique, so a single flat label/variant lookup drives
 * the badges without needing the track discriminator.
 */
export const invoiceStatusEventValueValues = [
  ...reviewStatusValues,
  ...clarificationStatusValues,
  ...paymentStatusValues,
  ...submissionStatusValues,
] as const;
export const invoiceStatusEventValueSchema = z.enum(invoiceStatusEventValueValues);
export type InvoiceStatusEventValue = z.infer<typeof invoiceStatusEventValueSchema>;

/**
 * Fee-schedule a position is billed under (`invoice_positions.goae_category`).
 *
 * `GOÄ`/`GOZ`/`GOT` are real fee schedules (Ziffer + Steigerungsfaktor). The
 * remaining values are **non-fee-schedule** categories (see
 * {@link nonScheduleGoaeCategoryValues}): they carry no Ziffer/Steigerungsfaktor
 * and their amount is `quantity × base_amount` (Anzahl × Basis):
 * - `Auslagenersatz` — §10 GOÄ expense reimbursement (Porto-/Versandkosten **and**
 *   Materialkosten).
 * - `Arznei-/Hilfsmittel` — per-Rezept medication/aids receipts (Apotheke/Sanitätshaus):
 *   Bezeichnung, Menge, Einzelpreis.
 * - `Material-/Laborkosten` — §9 GOZ practice-lab expenses billed as a single
 *   summary line on dental/orthodontic invoices (the itemised BEB/BEL breakdown
 *   is only in the attached Eigenlabor-/Materialbeleg).
 *
 * The category governs the **amount arithmetic** only. Reimbursement is decided
 * exclusively by the position's `benefit_category` running through the §8.4 tariff
 * pipeline — for the non-fee-schedule categories too. `Arznei-/Hilfsmittel` takes it
 * from the provider default (Apotheke → `ambulant`, Sanitätshaus → `hilfsmittel`) or
 * the user's pick; `Auslagenersatz` and `Material-/Laborkosten` derive it from the
 * invoice's honorar positions (see architecture §8.4).
 */
export const goaeCategoryValues = [
  'GOÄ',
  'GOZ',
  'GOT',
  'Auslagenersatz',
  'Arznei-/Hilfsmittel',
  'Material-/Laborkosten',
] as const;
export const goaeCategorySchema = z.enum(goaeCategoryValues);
export type GoaeCategory = z.infer<typeof goaeCategorySchema>;

/**
 * The non-fee-schedule position categories: no Ziffer/Steigerungsfaktor, amount is
 * `quantity × base_amount` (Anzahl × Basis). This governs the **amount arithmetic**
 * and the review UI (hidden Ziffer/Faktor fields, Betrag = Anzahl × Basis) only — it
 * says nothing about the reimbursement, which always runs the §8.4 tariff pipeline
 * under the position's `benefit_category`. See {@link goaeCategoryValues} and design
 * §5.5/§8.4.
 */
export const nonScheduleGoaeCategoryValues = [
  'Auslagenersatz',
  'Arznei-/Hilfsmittel',
  'Material-/Laborkosten',
] as const;
export type NonScheduleGoaeCategory = (typeof nonScheduleGoaeCategoryValues)[number];

/**
 * Whether `cat` is a non-fee-schedule category (Auslagenersatz, Arznei-/Hilfsmittel
 * or Material-/Laborkosten): billed as `quantity × base_amount`, no
 * Ziffer/Steigerungsfaktor. Governs amount arithmetic and the review UI only — the
 * reimbursement of these positions runs the same §8.4 tariff pipeline as any other.
 */
export function isNonScheduleCategory(
  cat: GoaeCategory | null | undefined,
): cat is NonScheduleGoaeCategory {
  return (nonScheduleGoaeCategoryValues as readonly unknown[]).includes(cat);
}

/** Channel an invoice was submitted through (`submissions.submitted_via`). */
export const submissionChannelValues = ['app', 'post', 'email'] as const;
export const submissionChannelSchema = z.enum(submissionChannelValues);
export type SubmissionChannel = z.infer<typeof submissionChannelSchema>;

/**
 * Benefit area a tariff reimbursement rule applies to (a `category` entry in
 * `tariff_components.included_benefits`). See §5.5 `included_benefits`.
 */
export const benefitCategoryValues = [
  'ambulant',
  'stationaer',
  'zahnbehandlung',
  'zahnersatz',
  'kieferorthopaedie',
  'heilmittel',
  'hilfsmittel',
  'wahlleistung',
  'sonstiges',
] as const;
export const benefitCategorySchema = z.enum(benefitCategoryValues);
export type BenefitCategory = z.infer<typeof benefitCategorySchema>;

/**
 * Scope a benefit `limit` caps spending over (a `limits[].scope` entry in
 * `tariff_components.included_benefits`): per treatment case, per policy year, or
 * lifelong. See §5.5 `included_benefits`.
 */
export const benefitLimitScopeValues = ['behandlung', 'jahr', 'lebenslang'] as const;
export const benefitLimitScopeSchema = z.enum(benefitLimitScopeValues);
export type BenefitLimitScope = z.infer<typeof benefitLimitScopeSchema>;

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reusable primitive schemas (IDs, money, dates) used across every entity.
// Keeping them here guarantees that, e.g., every monetary field validates
// identically wherever it appears.

import { z } from 'zod';

import { isValidIban, normalizeIban } from './utils/iban.js';

/** Entity identifier — a UUID stored as TEXT (see §5.5). */
export const uuid = z.string().uuid({ message: 'Muss eine gültige UUID sein' });

/**
 * A monetary amount in EUR, stored as `REAL`. Must be finite and non-negative;
 * rounded to whole cents to avoid binary-float drift creeping into the DB.
 */
export const money = z
  .number({ error: 'Betrag muss eine Zahl sein' })
  .finite('Betrag muss endlich sein')
  .nonnegative('Betrag darf nicht negativ sein')
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
    message: 'Betrag darf maximal zwei Nachkommastellen haben',
  });

/** A calendar date without time, formatted `YYYY-MM-DD` (SQLite `DATE`). */
export const isoDate = z
  .string()
  .date('Datum muss ein gültiges Kalenderdatum im Format JJJJ-MM-TT sein');

/** A bank account in the SEPA area. Blanks and lower case are fine, wrong digits are not. */
export const iban = z
  .string()
  .overwrite(normalizeIban)
  .refine(isValidIban, 'IBAN stimmt nicht, bitte mit der Rechnung vergleichen');

/** A timestamp formatted as an ISO-8601 datetime string (SQLite `DATETIME`). */
export const isoDateTime = z
  .string()
  .datetime({ offset: true, message: 'Zeitstempel muss ein gültiges ISO-8601-Datum sein' });

/**
 * Server-managed audit fields. Every persisted entity carries these; the
 * Create variants strip them (`id`/`created_at` are generated server-side).
 */
export const auditFields = {
  id: uuid,
  created_at: isoDateTime,
};

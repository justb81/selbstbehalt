// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The deterministic invoice check behind the MCP tool `check_invoice` (ADR-0020):
// the same fee-schedule rules the client applies (`@selbstbehalt/fee-rules`),
// plus amount, total and required-field plausibility. Pure read — nothing is
// persisted, and no reimbursement is calculated.

import {
  buildIndex,
  isAuslagenersatzDescription,
  loadFeeTable,
  lookupPosition,
  validatePositions,
  type FeeScheduleId,
  type FeeScheduleTable,
  type ParsedPosition,
} from '@selbstbehalt/fee-rules';
import {
  goaeCategorySchema,
  isNonScheduleCategory,
  isoDate,
  uuid,
  type InsuredPerson,
  type InvoiceWithPositions,
  type Person,
} from '@selbstbehalt/shared';
import { z } from 'zod';

import type { ApiRequest } from './tools.js';

const positionSchema = z.object({
  goae_number: z.string().describe('Ziffer; leer bei Auslagen und Arznei-/Hilfsmitteln'),
  goae_category: goaeCategorySchema.nullish().describe('Standard: GOÄ'),
  quantity: z.number().int().positive().optional(),
  multiplier: z.number().positive().describe('Steigerungsfaktor'),
  charged_amount: z.number().nonnegative(),
  base_amount: z.number().nonnegative().nullish().describe('Einzelpreis bei Auslagen'),
  treatment_date: isoDate.nullish(),
  description: z.string().nullish(),
  duration_minutes: z.number().positive().nullish(),
});

export const checkInvoiceInputSchema = z.object({
  invoice_id: uuid.optional(),
  positions: z.array(positionSchema).min(1).max(500).optional(),
  insured_person_id: uuid.optional().describe('für die Altersprüfung'),
  provider_name: z.string().nullish(),
  invoice_date: isoDate.nullish(),
  total_amount: z.number().nonnegative().nullish(),
});

export type CheckInvoiceInput = z.infer<typeof checkInvoiceInputSchema>;
type CheckPosition = z.infer<typeof positionSchema>;

async function read<T>(request: ApiRequest, path: string): Promise<T> {
  const response = await request(path);
  const body = (await response.json()) as T & { error?: { message: string } };
  if (!response.ok) throw new Error(body.error?.message ?? `HTTP ${response.status}`);
  return body;
}

/** Completed years between birth and treatment. */
function ageAt(birthDate: string, date: string): number {
  const years = Number(date.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return date.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

async function patientAge(
  request: ApiRequest,
  insuredPersonId: string | undefined,
  date: string | undefined,
): Promise<number | undefined> {
  if (!insuredPersonId || !date) return undefined;
  const insured = await read<InsuredPerson>(request, `/api/insured/${insuredPersonId}`);
  const person = await read<Person>(request, `/api/persons/${insured.person_id}`);
  return person.birth_date ? ageAt(person.birth_date, date) : undefined;
}

const cents = (value: number) => Math.round(value * 100) / 100;

export async function checkInvoice(input: CheckInvoiceInput, request: ApiRequest) {
  let data = input;
  if (input.invoice_id) {
    const invoice = await read<InvoiceWithPositions>(request, `/api/invoices/${input.invoice_id}`);
    data = { ...invoice, invoice_id: invoice.id };
  }
  const positions: CheckPosition[] = data.positions ?? [];
  if (positions.length === 0)
    throw new Error('Keine Positionen: invoice_id oder positions angeben');

  const missing: string[] = [];
  if (!data.provider_name) missing.push('provider_name');
  if (!data.invoice_date) missing.push('invoice_date');
  if (data.total_amount == null) missing.push('total_amount');
  positions.forEach((p, i) => {
    if (!p.treatment_date) missing.push(`positions[${i}].treatment_date`);
  });

  const scheduleOf = (p: CheckPosition): FeeScheduleId | null => {
    if (isNonScheduleCategory(p.goae_category) || isAuslagenersatzDescription(p.description)) {
      return null;
    }
    return p.goae_category === 'GOZ' || p.goae_category === 'GOT' ? p.goae_category : 'GOÄ';
  };

  const tables = new Map<FeeScheduleId, FeeScheduleTable>();
  const indexes = new Map<FeeScheduleId, ReturnType<typeof buildIndex>>();
  for (const schedule of new Set(positions.map(scheduleOf))) {
    if (!schedule) continue;
    const table = await loadFeeTable(schedule);
    tables.set(schedule, table);
    indexes.set(schedule, buildIndex(table));
  }

  const warnings: string[] = [];
  // Sparse on purpose: rows without a fee schedule stay holes (see validatePositions).
  const parsed: ParsedPosition[] = [];
  positions.forEach((p, i) => {
    const schedule = scheduleOf(p);
    const quantity = p.quantity ?? 1;
    if (!schedule) {
      if (p.base_amount != null && cents(quantity * p.base_amount) !== cents(p.charged_amount)) {
        warnings.push(`Position ${i}: Betrag ist nicht Anzahl × Einzelpreis.`);
      }
      return;
    }
    const position = lookupPosition(
      {
        ziffer: p.goae_number,
        quantity,
        multiplier: p.multiplier,
        chargedAmount: p.charged_amount,
        raw: p.goae_number,
        treatmentDate: p.treatment_date ?? null,
        detectedSchedule: null,
      },
      tables.get(schedule)!,
      indexes.get(schedule)!,
    );
    if (p.duration_minutes) position.durationMinutes = p.duration_minutes;
    parsed[i] = position;

    if (position.baseAmount != null) {
      const expected = cents(position.baseAmount * p.multiplier) * quantity;
      // The table's 1.0× amount is itself rounded, so allow the error to scale with the factor.
      const tolerance = quantity * 0.005 * (p.multiplier + 1) + 0.001;
      if (Math.abs(expected - p.charged_amount) > tolerance) {
        warnings.push(
          `Position ${i}: berechnet ${p.charged_amount} EUR, nach Tabelle ${cents(expected)} EUR ` +
            '(Abweichung kann z. B. aus der Minderung nach §6a GOÄ stammen).',
        );
      }
    }
  });

  const dates = positions.flatMap((p) => (p.treatment_date ? [p.treatment_date] : [])).sort();
  const age = await patientAge(request, data.insured_person_id, dates[0]);
  const validated = validatePositions(
    parsed,
    tables,
    indexes,
    age === undefined ? {} : { patientAgeYears: age },
  );

  const sum = cents(positions.reduce((total, p) => total + p.charged_amount, 0));
  if (data.total_amount != null && Math.abs(sum - data.total_amount) > 0.01) {
    warnings.push(
      `Summe der Positionen (${sum} EUR) weicht vom Rechnungsbetrag ab (${data.total_amount} EUR).`,
    );
  }

  const results = positions.map((p, i) => {
    const result = validated.positions[i];
    return {
      index: i,
      goae_number: p.goae_number,
      checked_against: scheduleOf(p),
      is_valid: result?.isValid ?? true,
      flags: result?.flags.map((f) => f.reason) ?? [],
      table_description: result?.description ?? null,
    };
  });

  const skipped = [
    'Häufigkeitsgrenzen über mehrere Rechnungen (Fall, Jahr, Lebenszeit) werden nicht geprüft.',
  ];
  if (age === undefined)
    skipped.push('Altersgrenzen: kein Geburtsdatum oder Leistungsdatum bekannt.');
  if (!positions.some((p) => p.duration_minutes)) {
    skipped.push('Mindestdauern: keine Dauer angegeben.');
  }

  return {
    valid: missing.length === 0 && results.every((r) => r.is_valid),
    positions: results,
    violations: validated.violations.map((v) => ({
      type: v.type,
      message: v.message,
      legal_text: v.sourceText,
      position_indices: v.positionIndices,
    })),
    warnings,
    missing_fields: missing,
    skipped_checks: skipped,
  };
}

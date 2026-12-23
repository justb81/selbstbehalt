// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/stats` aggregation endpoints (§5.4, issues #13 and #239). These are
// read-only roll-ups that drive the statistics page (#28):
//   - `GET /year/:year`                 calendar-year totals (costs, refunds, BRE)
//   - `GET /bre/:insuredPersonId`       an insured person's premium-refund ladder
//   - `GET /positions/:insuredPersonId` positions-by-Leistungsjahr roll-up (§8.5.1)
//   - `GET /reductions?group_by=...`    Kürzungs-/Ablehnungs-Roll-up (erstattet)
//   - `GET /validations`                Beanstandungen + Steigerungsfaktor-Verteilung
//
// The aggregation runs as SQL `SUM`s in the database (not row-by-row in JS), and
// the BRE projection reuses the shared ladder helper (#17) — no duplication. The one
// exception is what was paid out and self-borne: the Selbstbehalt is used up invoice
// by invoice, so those two sums add up `loadInvoiceAmounts`.

import {
  brePremiumOfYear,
  componentFor,
  projectedBREForStreak,
  reductionGroupBySchema,
  roundCents,
  type BREHistory,
  type BREHistoryYear,
  type MultiplierDistribution,
  type PositionYearRollup,
  type PositionYearRollupYear,
  type ReductionGroupBy,
  type ReductionRollup,
  type ReductionRollupGroup,
  type ValidationFlagCategory,
  type ValidationFlagRollupGroup,
  type ValidationRollup,
  type YearStats,
  uuid,
} from '@selbstbehalt/shared';
import { and, asc, eq, gte, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { Database } from '../db/client.js';
import {
  brePeriods,
  insuredPersons,
  invoiceCurrentStatus,
  invoicePositions,
  invoices,
  submissions,
} from '../db/schema.js';
import { assertExists, requireRow } from '../lib/db-helpers.js';
import { findInsuredPerson, loadComponents } from '../lib/insured-persons.js';
import { loadInvoiceAmounts, TREATMENT_YEAR } from '../lib/invoice-amounts.js';
import { pathParams, queryParams } from '../lib/validation.js';

/**
 * Categorises a `flag_reason` string into a {@link ValidationFlagCategory} by
 * matching the fixed German phrase templates the GOÄ parser emits
 * (`packages/fee-rules/src/goae-parser.ts`). `flag_reason` is
 * never user-edited, so substring matching on these constant templates is
 * stable — see #239 / #238 for why this lives here rather than as a persisted
 * column.
 */
const FLAG_CATEGORY_CASE = sql<ValidationFlagCategory>`
  case
    when ${invoicePositions.flag_reason} like '%Steigerungsfaktor%'
      or ${invoicePositions.flag_reason} like '%festem Gebührensatz%' then 'steigerungsfaktor'
    when ${invoicePositions.flag_reason} like '%nicht nebeneinander berechnungsfähig%' then 'ausschluss'
    when ${invoicePositions.flag_reason} like '%nur zusammen mit%' then 'erfordert'
    when ${invoicePositions.flag_reason} like '%Bestandteil der Leistung%' then 'bestandteil'
    when ${invoicePositions.flag_reason} like '%Höchstwert%' then 'hoechstwert'
    when ${invoicePositions.flag_reason} like '%ist höchstens%' then 'frequenz'
    when ${invoicePositions.flag_reason} like '%Mindestdauer%' then 'dauer'
    when ${invoicePositions.flag_reason} like '%Lebensjahr%'
      or ${invoicePositions.flag_reason} like '%Alter von%' then 'alter'
    when ${invoicePositions.flag_reason} like '%passt nicht zur Ziffer%' then 'betrag'
    when ${invoicePositions.flag_reason} like '%nicht bekannt%'
      or ${invoicePositions.flag_reason} like '%Ziffer erkannt%' then 'unbekannte_ziffer'
    else 'sonstiges'
  end
`;

/**
 * The column each `group_by` dimension of `GET /reductions` groups by. A tariff has none:
 * it follows from person and benefit area (`componentFor`), which every row carries.
 */
function reductionGroupColumn(groupBy: ReductionGroupBy) {
  switch (groupBy) {
    case 'tariff':
      return invoices.insured_person_id;
    case 'provider_name':
      return invoices.provider_name;
    case 'provider_type':
      return invoices.provider_type;
    case 'goae_number':
      return invoicePositions.goae_number;
  }
}

const yearParams = pathParams(z.object({ year: z.coerce.number().int().min(1900).max(2200) }));
const insuredPersonParams = pathParams(z.object({ insuredPersonId: uuid }));
const reductionsQuery = queryParams(z.object({ group_by: reductionGroupBySchema }));

export function createStatsRoute(db: Database) {
  return new Hono()
    .get('/year/:year', yearParams, (c) => {
      const { year } = c.req.valid('param');
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;

      const inYear = and(
        gte(invoices.invoice_date, yearStart),
        lte(invoices.invoice_date, yearEnd),
      );

      // Invoices of the year, summed by invoice_date. COALESCE turns the empty
      // set (and NULL eligible_amount) into 0 instead of NULL.
      const invoiceAgg = db
        .select({
          count: sql<number>`count(*)`,
          total: sql<number>`coalesce(sum(${invoices.total_amount}), 0)`,
          eligible: sql<number>`coalesce(sum(${invoices.eligible_amount}), 0)`,
        })
        .from(invoices)
        .where(inYear)
        .get();

      const amounts = loadInvoiceAmounts(db);
      // Self-borne share of the year's invoices.
      const selfPaid = db
        .select({ id: invoices.id })
        .from(invoices)
        .where(inYear)
        .all()
        .reduce((sum, { id }) => sum + (amounts.get(id)?.selfPaid ?? 0), 0);
      // Refunds actually received in the year: what was paid out after the Selbstbehalt
      // on invoices whose submission has its refund_date in this year.
      const payout = db
        .select({ id: submissions.invoice_id })
        .from(submissions)
        .where(and(gte(submissions.refund_date, yearStart), lte(submissions.refund_date, yearEnd)))
        .all()
        .reduce((sum, { id }) => sum + (amounts.get(id)?.payout ?? 0), 0);

      // Premium refund booked in the year across all insured persons.
      const breAgg = db
        .select({ bre: sql<number>`coalesce(sum(${brePeriods.bre_amount}), 0)` })
        .from(brePeriods)
        .where(eq(brePeriods.year, year))
        .get();

      const body: YearStats = {
        year,
        invoice_count: invoiceAgg?.count ?? 0,
        total_amount: roundCents(invoiceAgg?.total ?? 0),
        eligible_amount: roundCents(invoiceAgg?.eligible ?? 0),
        self_paid_amount: roundCents(selfPaid),
        refund_amount: roundCents(payout),
        bre_amount: roundCents(breAgg?.bre ?? 0),
      };
      return c.json(body);
    })
    .get('/bre/:insuredPersonId', insuredPersonParams, (c) => {
      const { insuredPersonId } = c.req.valid('param');
      const insured = requireRow(
        () => findInsuredPerson(db, insuredPersonId),
        'Versicherte Person nicht gefunden',
      );

      const rows = db
        .select()
        .from(brePeriods)
        .where(eq(brePeriods.insured_person_id, insuredPersonId))
        .orderBy(asc(brePeriods.year))
        .all();

      const years: BREHistoryYear[] = rows.map((row) => ({
        year: row.year,
        streak_years: row.streak_years,
        bre_amount: roundCents(row.bre_amount),
        // Project from the recorded streak via the shared helper (#17). Without a
        // bre_structure there is no ladder to project, so fall back to the stored
        // value (which is itself nullable).
        projected_bre: insured.bre_structure
          ? projectedBREForStreak(
              insured.bre_structure,
              brePremiumOfYear(insured.components, row.year),
              row.streak_years,
            )
          : (row.projected_bre ?? null),
      }));

      const body: BREHistory = { insured_person_id: insuredPersonId, years };
      return c.json(body);
    })
    .get('/positions/:insuredPersonId', insuredPersonParams, (c) => {
      const { insuredPersonId } = c.req.valid('param');
      assertExists(db, insuredPersons, insuredPersonId, 'Versicherte Person nicht gefunden');

      // §8.5.1 status rule: reimbursed (`submission = erstattet`) positions contribute
      // `refund_amount` (actual), all other reviewed positions contribute
      // `eligible_amount` (estimate); unreviewed (`review = neu`) invoices are excluded
      // entirely — `charged_amount` sums the rest.
      const rows = db
        .select({
          year: TREATMENT_YEAR,
          charged: sql<number>`coalesce(sum(${invoicePositions.charged_amount}), 0)`,
          eligible: sql<number>`coalesce(sum(case when ${invoiceCurrentStatus.submission} != 'erstattet' then ${invoicePositions.eligible_amount} else 0 end), 0)`,
          refund: sql<number>`coalesce(sum(case when ${invoiceCurrentStatus.submission} = 'erstattet' then ${invoicePositions.refund_amount} else 0 end), 0)`,
        })
        .from(invoicePositions)
        .innerJoin(invoices, eq(invoices.id, invoicePositions.invoice_id))
        .innerJoin(invoiceCurrentStatus, eq(invoiceCurrentStatus.invoice_id, invoices.id))
        .where(
          and(
            eq(invoices.insured_person_id, insuredPersonId),
            ne(invoiceCurrentStatus.review, 'neu'),
          ),
        )
        .groupBy(TREATMENT_YEAR)
        .orderBy(asc(TREATMENT_YEAR))
        .all();

      const years: PositionYearRollupYear[] = rows.map((row) => ({
        year: row.year,
        charged_amount: roundCents(row.charged),
        eligible_amount: roundCents(row.eligible),
        refund_amount: roundCents(row.refund),
      }));

      const body: PositionYearRollup = { insured_person_id: insuredPersonId, years };
      return c.json(body);
    })
    .get('/reductions', reductionsQuery, (c) => {
      const { group_by: groupBy } = c.req.valid('query');

      // Only `erstattet` positions have a meaningful eligible-vs-refund gap.
      // Positions with `refund_amount = null` are "not yet decided" and are
      // reported only via `open_count`, never folded into the € sums as 0.
      const sums = {
        eligible_amount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is not null then coalesce(${invoicePositions.eligible_amount}, 0) else 0 end), 0)`,
        refund_amount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is not null then ${invoicePositions.refund_amount} else 0 end), 0)`,
        reduction_amount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is not null then max(0, coalesce(${invoicePositions.eligible_amount}, 0) - ${invoicePositions.refund_amount}) else 0 end), 0)`,
        rejection_count: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} = 0 and coalesce(${invoicePositions.eligible_amount}, 0) > 0 then 1 else 0 end), 0)`,
        rejection_amount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} = 0 and coalesce(${invoicePositions.eligible_amount}, 0) > 0 then ${invoicePositions.eligible_amount} else 0 end), 0)`,
        open_count: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is null then 1 else 0 end), 0)`,
      };
      const column = reductionGroupColumn(groupBy);
      const rows = db
        .select({
          group: column,
          insured_person_id: invoices.insured_person_id,
          category: invoicePositions.benefit_category,
          ...sums,
        })
        .from(invoicePositions)
        .innerJoin(invoices, eq(invoices.id, invoicePositions.invoice_id))
        .innerJoin(invoiceCurrentStatus, eq(invoiceCurrentStatus.invoice_id, invoices.id))
        .where(eq(invoiceCurrentStatus.submission, 'erstattet'))
        .groupBy(column, invoices.insured_person_id, invoicePositions.benefit_category)
        .all();

      const components = loadComponents(db);
      const groups = new Map<string | null, ReductionRollupGroup>();
      for (const { group: value, insured_person_id, category, ...row } of rows) {
        const group =
          groupBy === 'tariff'
            ? (componentFor(components.get(insured_person_id) ?? [], category)?.tariff_name ?? null)
            : value;
        const known = groups.get(group);
        groups.set(group, {
          group,
          eligible_amount: roundCents((known?.eligible_amount ?? 0) + row.eligible_amount),
          refund_amount: roundCents((known?.refund_amount ?? 0) + row.refund_amount),
          reduction_amount: roundCents((known?.reduction_amount ?? 0) + row.reduction_amount),
          rejection_count: (known?.rejection_count ?? 0) + row.rejection_count,
          rejection_amount: roundCents((known?.rejection_amount ?? 0) + row.rejection_amount),
          open_count: (known?.open_count ?? 0) + row.open_count,
        });
      }

      const body: ReductionRollup = { group_by: groupBy, groups: [...groups.values()] };
      return c.json(body);
    })
    .get('/validations', (c) => {
      const flagRows = db
        .select({
          category: FLAG_CATEGORY_CASE,
          count: sql<number>`count(*)`,
          charged: sql<number>`coalesce(sum(${invoicePositions.charged_amount}), 0)`,
        })
        .from(invoicePositions)
        .where(eq(invoicePositions.is_valid, false))
        .groupBy(FLAG_CATEGORY_CASE)
        .all();

      const flags: ValidationFlagRollupGroup[] = flagRows.map((row) => ({
        category: row.category,
        count: row.count,
        charged_amount: roundCents(row.charged),
      }));

      // Steigerungsfaktor distribution across all positions with a known
      // goae_category (independent of is_valid — it contextualises flagged
      // outliers against the whole category's spread).
      const multiplierRows = db
        .select({
          category: invoicePositions.goae_category,
          count: sql<number>`count(*)`,
          avg: sql<number>`avg(${invoicePositions.multiplier})`,
          min: sql<number>`min(${invoicePositions.multiplier})`,
          max: sql<number>`max(${invoicePositions.multiplier})`,
        })
        .from(invoicePositions)
        .where(isNotNull(invoicePositions.goae_category))
        .groupBy(invoicePositions.goae_category)
        .all();

      const multiplier_distribution: MultiplierDistribution[] = multiplierRows.flatMap((row) =>
        row.category == null
          ? []
          : [
              {
                goae_category: row.category,
                count: row.count,
                avg_multiplier: roundCents(row.avg),
                min_multiplier: row.min,
                max_multiplier: row.max,
              },
            ],
      );

      const body: ValidationRollup = { flags, multiplier_distribution };
      return c.json(body);
    });
}

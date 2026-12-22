// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/stats` aggregation endpoints (§5.4, issues #13 and #239). These are
// read-only roll-ups that drive the dashboard (#23) and the statistics page
// (#28):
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
} from '@selbstbehalt/shared';
import { and, asc, eq, gte, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import type { Database } from '../db/client.js';
import {
  brePeriods,
  insuredPersons,
  invoiceCurrentStatus,
  invoicePositions,
  invoices,
  submissions,
} from '../db/schema.js';
import { loadInvoiceAmounts, TREATMENT_YEAR } from '../lib/invoice-amounts.js';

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

/** The column each `group_by` dimension of `GET /reductions` groups by. */
function reductionGroupColumn(groupBy: ReductionGroupBy) {
  switch (groupBy) {
    case 'tariff':
      return insuredPersons.tariff_name;
    case 'provider_name':
      return invoices.provider_name;
    case 'provider_type':
      return invoices.provider_type;
    case 'goae_number':
      return invoicePositions.goae_number;
  }
}

/** Parse and bounds-check the `:year` path param, throwing 400 on bad input. */
function parseYear(raw: string): number {
  const year = Number(raw);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) {
    throw new HTTPException(400, { message: `Ungültiges Jahr: '${raw}' (erwartet JJJJ)` });
  }
  return year;
}

export function createStatsRoute(db: Database) {
  return new Hono()
    .get('/year/:year', (c) => {
      const year = parseYear(c.req.param('year'));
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
    .get('/bre/:insuredPersonId', (c) => {
      const insuredPersonId = c.req.param('insuredPersonId');
      const insured = db
        .select()
        .from(insuredPersons)
        .where(eq(insuredPersons.id, insuredPersonId))
        .get();
      if (!insured) throw new HTTPException(404, { message: 'Versicherte Person nicht gefunden' });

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
          ? projectedBREForStreak(insured.bre_structure, insured.monthly_premium, row.streak_years)
          : (row.projected_bre ?? null),
      }));

      const body: BREHistory = { insured_person_id: insuredPersonId, years };
      return c.json(body);
    })
    .get('/positions/:insuredPersonId', (c) => {
      const insuredPersonId = c.req.param('insuredPersonId');
      const insured = db
        .select({ id: insuredPersons.id })
        .from(insuredPersons)
        .where(eq(insuredPersons.id, insuredPersonId))
        .get();
      if (!insured) throw new HTTPException(404, { message: 'Versicherte Person nicht gefunden' });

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
    .get('/reductions', (c) => {
      const parsed = reductionGroupBySchema.safeParse(c.req.query('group_by'));
      if (!parsed.success) {
        throw new HTTPException(400, {
          message: `Ungültige group_by-Dimension: '${c.req.query('group_by') ?? ''}' (erwartet tariff/provider_name/provider_type/goae_number)`,
        });
      }
      const groupBy = parsed.data;
      const groupColumn = reductionGroupColumn(groupBy);

      // Only `erstattet` positions have a meaningful eligible-vs-refund gap.
      // Positions with `refund_amount = null` are "not yet decided" and are
      // reported only via `open_count`, never folded into the € sums as 0.
      const rows = db
        .select({
          group: groupColumn,
          eligible: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is not null then coalesce(${invoicePositions.eligible_amount}, 0) else 0 end), 0)`,
          refund: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is not null then ${invoicePositions.refund_amount} else 0 end), 0)`,
          reduction: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is not null then max(0, coalesce(${invoicePositions.eligible_amount}, 0) - ${invoicePositions.refund_amount}) else 0 end), 0)`,
          rejectionCount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} = 0 and coalesce(${invoicePositions.eligible_amount}, 0) > 0 then 1 else 0 end), 0)`,
          rejectionAmount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} = 0 and coalesce(${invoicePositions.eligible_amount}, 0) > 0 then ${invoicePositions.eligible_amount} else 0 end), 0)`,
          openCount: sql<number>`coalesce(sum(case when ${invoicePositions.refund_amount} is null then 1 else 0 end), 0)`,
        })
        .from(invoicePositions)
        .innerJoin(invoices, eq(invoices.id, invoicePositions.invoice_id))
        .innerJoin(invoiceCurrentStatus, eq(invoiceCurrentStatus.invoice_id, invoices.id))
        .innerJoin(insuredPersons, eq(insuredPersons.id, invoices.insured_person_id))
        .where(eq(invoiceCurrentStatus.submission, 'erstattet'))
        .groupBy(groupColumn)
        .all();

      const groups: ReductionRollupGroup[] = rows.map((row) => ({
        group: row.group,
        eligible_amount: roundCents(row.eligible),
        refund_amount: roundCents(row.refund),
        reduction_amount: roundCents(row.reduction),
        rejection_count: row.rejectionCount,
        rejection_amount: roundCents(row.rejectionAmount),
        open_count: row.openCount,
      }));

      const body: ReductionRollup = { group_by: groupBy, groups };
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
                avg_multiplier: Math.round(row.avg * 100) / 100,
                min_multiplier: row.min,
                max_multiplier: row.max,
              },
            ],
      );

      const body: ValidationRollup = { flags, multiplier_distribution };
      return c.json(body);
    });
}

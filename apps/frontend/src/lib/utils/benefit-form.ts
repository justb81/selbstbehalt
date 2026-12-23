// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The benefits of a Tarifbaustein in words and as a form, one Leistungsbereich at a time
// (docs/architecture.md §5.2, §5.5 `included_benefits`). What a rule means for an invoice is
// calculated by the Erstattungs-Engine (§8.4) alone, also for the sample on the form.
//
// Pure and deterministic: the reference date is injected.

import { addMonths, differenceInYears } from 'date-fns';
import {
  benefitCategoryValues,
  formatDate,
  formatEur,
  toCalendarDate,
  todayIso,
  type AnnualStaffelEntry,
  type BenefitCategory,
  type BenefitLimit,
  type BenefitLimitScope,
  type IncludedBenefit,
  type IncludedBenefits,
  type TariffComponent,
} from '@selbstbehalt/shared';

import { annualCap, computeErstattung } from './erstattungs-engine.js';
import type { ComponentContext, FamilyMember } from './family.js';
import { count } from './today-tasks.js';

// ── In words ─────────────────────────────────────────────────────────────────

/** What a Höchstbetrag is measured over, as it reads after the amount. */
export const LIMIT_SCOPE_WORDS: Record<BenefitLimitScope, string> = {
  jahr: 'im Jahr',
  behandlung: 'je Behandlung',
  lebenslang: 'insgesamt',
};

const formatNumber = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 });

/** „100 %", or „80 / 50 %" where the rate depends on the amount. */
export function rateLabel({ tiers }: IncludedBenefit): string {
  const rates = tiers?.map(({ pct }) => formatNumber(pct)) ?? ['100'];
  return `${rates.join(' / ')} %`;
}

function limitWords({ scope, max_amount, age_min, age_max }: BenefitLimit): string {
  const age =
    age_min !== undefined && age_max !== undefined
      ? ` von ${age_min} bis ${age_max} Jahren`
      : age_min !== undefined
        ? ` ab ${age_min} Jahren`
        : age_max !== undefined
          ? ` bis ${age_max} Jahre`
          : '';
  return `höchstens ${formatEur(max_amount)} ${LIMIT_SCOPE_WORDS[scope]}${age}`;
}

/** What else applies to an area, in one line; empty when nothing does. */
export function conditionsLabel(benefit: IncludedBenefit): string {
  const { waiting, firstYears, limits, beihilfe } = benefitForm(benefit);
  const years = firstYears.caps.length;
  const caps = limitsOf(benefit);
  const words = [
    waiting.on && `${count(waiting.months!, 'Monat', 'Monate')} Wartezeit`,
    firstYears.on &&
      (firstYears.openEnd
        ? years === 1
          ? 'erstes Jahr begrenzt'
          : `erste ${years} Jahre begrenzt`
        : `höchstens ${formatEur(firstYears.caps.at(-1)!.amount)} insgesamt`),
    limits.on && (caps.length === 1 ? limitWords(caps[0]!) : `${caps.length} Höchstbeträge`),
    beihilfe.on && `${formatNumber(beihilfe.pct!)} % trägt die Beihilfe`,
  ].filter((part) => part !== false);
  const line = words.join(', ');
  return line.charAt(0).toLocaleUpperCase('de') + line.slice(1);
}

// ── The form ─────────────────────────────────────────────────────────────────

type Entry = number | null;

export interface LimitRow {
  scope: BenefitLimitScope;
  amount: Entry;
  byAge: boolean;
  from: Entry;
  to: Entry;
}

/** One area as it is entered. What is switched off keeps its values until saving. */
export interface BenefitForm {
  /** The rate depends on the amount: `tiers`, and `rest` above the last of them. */
  byAmount: boolean;
  rate: Entry;
  tiers: { upTo: Entry; pct: Entry }[];
  rest: Entry;
  waiting: { on: boolean; months: Entry };
  /** What the first years pay together, one entry per insurance year. */
  firstYears: { on: boolean; caps: { amount: Entry }[]; openEnd: boolean };
  limits: { on: boolean; rows: LimitRow[] };
  /** The share the Beihilfe pays, so that the tariff only covers the rest. */
  beihilfe: { on: boolean; pct: Entry };
}

/** A limit without an amount caps nothing. */
const limitsOf = ({ limits = [] }: IncludedBenefit) =>
  limits.filter(({ max_amount }) => max_amount !== null);

/** Every insurance year up to the last capped one, also those the tariff does not name. */
function capsOf(staffel: AnnualStaffelEntry[]): { amount: Entry }[] {
  const last = staffel.at(-1);
  if (!last || staffel.every(({ cumulative_cap }) => cumulative_cap === null)) return [];
  const years = last.cumulative_cap === null ? last.policy_year - 1 : last.policy_year;
  return Array.from({ length: years }, (_, i) => ({ amount: annualCap(staffel, i + 1) }));
}

export const newLimit = (): LimitRow => ({
  scope: 'jahr',
  amount: null,
  byAge: false,
  from: null,
  to: null,
});

/** What the form starts with; a new area pays everything. */
export function benefitForm(benefit?: IncludedBenefit): BenefitForm {
  const tiers = benefit?.tiers ?? [{ up_to: null, pct: 100 }];
  const steps = tiers.slice(0, -1);
  const last = tiers.at(-1)!.pct;
  const byAmount = steps.length > 0;
  const months = benefit?.waiting_period_months ?? 0;
  const staffel = benefit?.annual_staffel ?? [];
  const caps = capsOf(staffel);
  const limits = benefit ? limitsOf(benefit) : [];
  const beihilfe = benefit?.beihilfe_satz ?? 0;

  return {
    byAmount,
    rate: byAmount ? steps[0]!.pct : last,
    tiers: byAmount
      ? steps.map(({ up_to, pct }) => ({ upTo: up_to, pct }))
      : [{ upTo: null, pct: last }],
    rest: byAmount ? last : null,
    waiting: { on: months > 0, months: months || null },
    firstYears: {
      on: caps.length > 0,
      caps: caps.length > 0 ? caps : [{ amount: null }],
      openEnd: caps.length === 0 || staffel.at(-1)!.cumulative_cap === null,
    },
    limits: {
      on: limits.length > 0,
      rows:
        limits.length > 0
          ? limits.map(({ scope, max_amount, age_min, age_max }) => ({
              scope,
              amount: max_amount,
              byAge: age_min !== undefined || age_max !== undefined,
              from: age_min ?? null,
              to: age_max ?? null,
            }))
          : [newLimit()],
    },
    beihilfe: { on: beihilfe > 0, pct: beihilfe || null },
  };
}

/** Why the form cannot be saved yet, and the field it is about. */
export interface FormProblem {
  field: string;
  message: string;
}

const isPct = (value: Entry): value is number => value !== null && value >= 0 && value <= 100;
const isAmount = (value: Entry): value is number =>
  value !== null && value >= 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
const isCount = (value: Entry): value is number => value !== null && Number.isInteger(value);

function* problemsOf(form: BenefitForm): Generator<FormProblem> {
  const pct = 'Bitte einen Prozentsatz von 0 bis 100 eingeben.';
  const amount = 'Bitte einen Betrag in Euro eingeben.';

  if (!form.byAmount) {
    if (!isPct(form.rate)) yield { field: 'rate', message: pct };
  } else {
    for (const [i, tier] of form.tiers.entries()) {
      const field = `tier-${i}`;
      if (!isAmount(tier.upTo) || tier.upTo === 0) yield { field, message: amount };
      else if (i > 0 && tier.upTo <= (form.tiers[i - 1]!.upTo ?? 0)) {
        yield { field, message: 'Jede Stufe muss bei einem höheren Betrag enden als die davor.' };
      }
      if (!isPct(tier.pct)) yield { field: `${field}-pct`, message: pct };
    }
    if (!isPct(form.rest)) yield { field: 'rest', message: pct };
  }

  if (form.waiting.on && !(isCount(form.waiting.months) && form.waiting.months > 0)) {
    yield { field: 'waiting', message: 'Bitte die Wartezeit in ganzen Monaten eingeben.' };
  }

  if (form.firstYears.on) {
    for (const [i, cap] of form.firstYears.caps.entries()) {
      const field = `cap-${i}`;
      if (!isAmount(cap.amount)) yield { field, message: amount };
      else if (i > 0 && cap.amount < (form.firstYears.caps[i - 1]!.amount ?? 0)) {
        yield { field, message: 'Zusammen kann es nicht weniger sein als bis zum Jahr davor.' };
      }
    }
  }

  if (form.limits.on) {
    for (const [i, limit] of form.limits.rows.entries()) {
      const field = `limit-${i}`;
      if (!isAmount(limit.amount)) yield { field, message: amount };
      if (!limit.byAge) continue;
      const { from, to } = limit;
      const isValid = [from, to].every((age) => age === null || (isCount(age) && age >= 0));
      if (!isValid || (from === null && to === null)) {
        yield { field: `${field}-from`, message: 'Bitte das Alter in ganzen Jahren eingeben.' };
      } else if (from !== null && to !== null && from > to) {
        yield { field: `${field}-to`, message: 'Das Alter „bis“ liegt vor dem Alter „von“.' };
      }
    }
  }

  if (form.beihilfe.on && !(isPct(form.beihilfe.pct) && form.beihilfe.pct > 0)) {
    yield { field: 'beihilfe', message: pct };
  }
}

/** The first thing to correct, `null` when the form can be saved. */
export const formProblem = (form: BenefitForm): FormProblem | null =>
  problemsOf(form).next().value ?? null;

/** The entered rules of an area, `null` while something has to be corrected. */
export function benefitOf(category: BenefitCategory, form: BenefitForm): IncludedBenefit | null {
  if (formProblem(form)) return null;
  const { byAmount, rate, tiers, rest, waiting, firstYears, limits, beihilfe } = form;
  return {
    category,
    ...(waiting.on && { waiting_period_months: waiting.months! }),
    ...(beihilfe.on && { beihilfe_satz: beihilfe.pct! }),
    tiers: byAmount
      ? [...tiers.map(({ upTo, pct }) => ({ up_to: upTo, pct: pct! })), { up_to: null, pct: rest! }]
      : [{ up_to: null, pct: rate! }],
    ...(limits.on && {
      limits: limits.rows.map(({ scope, amount, byAge, from, to }) => ({
        scope,
        max_amount: amount,
        ...(byAge && from !== null && { age_min: from }),
        ...(byAge && to !== null && { age_max: to }),
      })),
    }),
    ...(firstYears.on && {
      annual_staffel: [
        ...firstYears.caps.map(({ amount }, i) => ({ policy_year: i + 1, cumulative_cap: amount })),
        ...(firstYears.openEnd
          ? [{ policy_year: firstYears.caps.length + 1, cumulative_cap: null }]
          : []),
      ],
    }),
  };
}

/** „Im 1. Jahr", then „Bis zum 2. Jahr zusammen". */
export const capLabel = (index: number): string =>
  index === 0 ? 'Im 1. Jahr' : `Bis zum ${index + 1}. Jahr zusammen`;

/** Where the waiting period stands today. */
export function waitingHint(
  { on, months }: BenefitForm['waiting'],
  start: string | null,
  asOf: Date,
) {
  if (!on || !isCount(months) || months <= 0) return 'Der Tarif zahlt erst nach einigen Monaten';
  if (!start) return 'Versicherungsbeginn fehlt noch';
  const end = addMonths(toCalendarDate(start), months);
  return `${end <= asOf ? 'Vorbei seit' : 'Zahlt ab'} ${formatDate(todayIso(end))}`;
}

/** Which insurance year it is, for the caps of the first years. */
export function insuranceYearHint(start: string | null, asOf: Date): string {
  if (!start) return 'Versicherungsbeginn fehlt noch';
  const year = differenceInYears(asOf, toCalendarDate(start)) + 1;
  return year > 0
    ? `Heute läuft das ${year}. Versicherungsjahr`
    : `Beginnt am ${formatDate(start)}`;
}

// ── The sample ───────────────────────────────────────────────────────────────

/** An amount that shows what the tiers do. */
export const sampleAmount = ({ byAmount, tiers }: BenefitForm): number =>
  (byAmount && (tiers.at(-1)?.upTo ?? 0) * 1.5) || 1000;

/**
 * What the tariff pays for an invoice of today, with the reason when it is not everything.
 * `null` when that depends on a start of the cover that is not known.
 */
export function sampleRefund(
  benefit: IncludedBenefit,
  amount: number,
  { start, birthDate, asOf }: { start: string | null; birthDate: string | null; asOf: Date },
): { amount: number; note: string | undefined } | null {
  if (!start && (benefit.waiting_period_months || benefit.annual_staffel)) return null;
  const { eligibleAmount, byCategory } = computeErstattung({
    positions: [{ category: benefit.category, chargedAmount: amount }],
    benefits: { benefits: [benefit] },
    invoiceDate: asOf,
    coverageStart: start ?? asOf,
    birthDate,
  });
  const [area] = byCategory;
  // That the tiers were applied shows in the amount itself.
  return { amount: eligibleAmount, note: area?.cappedBy === 'tier' ? undefined : area?.note };
}

// ── All areas of a component ─────────────────────────────────────────────────

export const benefitFor = (
  benefits: IncludedBenefits | null | undefined,
  category: BenefitCategory,
): IncludedBenefit | undefined => benefits?.benefits.find((b) => b.category === category);

/**
 * The benefits with one area replaced, or without it when `benefit` is `null`. Without any
 * area they are unknown again, not „pays nothing".
 */
export function withBenefit(
  benefits: IncludedBenefits | null | undefined,
  category: BenefitCategory,
  benefit: IncludedBenefit | null,
): IncludedBenefits | null {
  const others = (benefits?.benefits ?? []).filter((b) => b.category !== category);
  const all = [...others, ...(benefit ? [benefit] : [])].toSorted(
    (a, b) => benefitCategoryValues.indexOf(a.category) - benefitCategoryValues.indexOf(b.category),
  );
  return all.length > 0 ? { benefits: all } : null;
}

/** Two notations of the same rules count as the same. */
export function sameBenefits(
  a: IncludedBenefits | null | undefined,
  b: IncludedBenefits | null | undefined,
): boolean {
  const canonical = (benefits: IncludedBenefits | null | undefined) =>
    JSON.stringify(
      benefitCategoryValues.map((category) => {
        const benefit = benefitFor(benefits, category);
        return benefit ? benefitOf(category, benefitForm(benefit)) : null;
      }),
    );
  return canonical(a) === canonical(b);
}

/** The same component of someone else in the household. */
export interface Counterpart {
  person: FamilyMember;
  component: TariffComponent;
}

/**
 * Who has the same kind of component with the same insurer, so that benefits can be taken
 * over. Someone with several of that kind only counts when the tariff tells which one.
 */
export function counterparts(
  members: readonly FamilyMember[],
  { person, cover, component }: ComponentContext,
): Counterpart[] {
  return members
    .filter(({ id }) => id !== person.id)
    .flatMap((other) => {
      const candidates = other.coverages
        .filter((c) => !c.ended && c.contract.insurer_name === cover.contract.insurer_name)
        .flatMap(({ insured }) => insured.components.filter((c) => c.kind === component.kind));
      const match =
        candidates.length === 1
          ? candidates[0]
          : candidates.find((c) => c.tariff_name && c.tariff_name === component.tariff_name);
      return match ? [{ person: other, component: match }] : [];
    });
}

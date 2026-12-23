// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Named seed scenarios for the integration profile (issue #378).
//
// Each scenario is a *precondition*: it builds a complete Person → Vertrag →
// versicherte Person → Rechnung → Positionen chain through the **real** REST API,
// so the fixture itself already exercises the server-side Zod validation, the
// derived-amount aggregation (`eligible_amount`/`self_paid_amount`) and the
// append-only status-event log — none of which a `page.route()` mock can.
//
// Alongside the created rows each scenario returns the facts the UI must show for
// it (`today`), so the data-driven specs assert against one hand-written
// expectation per scenario instead of recomputing them from the app's own code.

import type { InvoicePositionInput, TariffComponentCreate } from '@selbstbehalt/shared';
import {
  breLadder,
  fullCover,
  MUSTERMANN_BERATUNG,
  MUSTERMANN_ERIKA,
  MUSTERMANN_ERIKA_COVER,
  MUSTERMANN_INSURER,
  MUSTERMANN_JONAS,
  MUSTERMANN_LENA,
  MUSTERMANN_LENA_COVER,
  MUSTERMANN_MAX,
  premium,
  STEIGERUNG_FLAG_REASON,
} from '@selbstbehalt/shared/testing';

import type { SeedApi } from './backend';

/**
 * The Leistungsjahr the start page and the Selbstbehalt radar describe. Scenarios
 * are pinned to it (rather than to fixed dates) so they keep describing "this
 * year" as the calendar rolls over.
 */
export const CURRENT_YEAR = new Date().getFullYear();

/** An ISO date inside the current Leistungsjahr. */
function thisYear(monthDay: string): string {
  return `${CURRENT_YEAR}-${monthDay}`;
}

/** An ISO date inside the previous Leistungsjahr. */
function lastYear(monthDay: string): string {
  return `${CURRENT_YEAR - 1}-${monthDay}`;
}

/** One line of the start page: which invoice, why it is there, and its button. */
export interface TodayEntry {
  provider: string;
  reason: string | RegExp;
  action: 'Prüfen' | 'Klären' | 'Ist bezahlt' | 'Einreichen' | 'Eintragen' | 'Ansehen';
}

/** What the start page must show for a seeded scenario. */
export interface TodayFacts {
  /** The line below the heading. */
  summary: string | RegExp;
  /** Tasks, most urgent first; the first one is the highlighted card. */
  tasks: TodayEntry[];
  /** „Läuft gerade". */
  waiting: TodayEntry[];
  /** „Lohnt sich Einreichen?" per versicherte Person, most actionable first. */
  outlooks: { person: string; text: string | RegExp }[];
}

/** A rule-compliant GOÄ line (Steigerungsfaktor within the §5 limit). */
function goaePosition(over: {
  goae_number: string;
  description: string;
  base_amount: number;
  charged_amount: number;
  treatment_date: string;
}): InvoicePositionInput {
  return {
    goae_category: 'GOÄ',
    benefit_category: 'ambulant',
    multiplier: 2.3,
    eligible_amount: over.charged_amount,
    is_valid: true,
    ...over,
  };
}

/**
 * A household member with a Vollversicherung of their own, held `yearsAgo` years.
 * The leistungsfrei streak starts on 1 January of last year unless `streakStart`
 * says otherwise.
 */
async function seedMember(
  api: SeedApi,
  member: {
    name: string;
    birthDate: string;
    insurer: string;
    contractNo: string;
    yearsAgo: number;
    kvnr: string;
    tariff: string;
    premium: number;
    sb: number;
    benefits: TariffComponentCreate['included_benefits'];
    streakStart?: string;
    /** Also dates the cover itself from the Vertrag's start. */
    coverDated?: boolean;
  },
) {
  const coverStart = `${CURRENT_YEAR - member.yearsAgo}-01-01`;
  const person = await api.createPerson({ name: member.name, birth_date: member.birthDate });
  const contract = await api.createContract({
    policyholder_id: person.id,
    insurer_name: member.insurer,
    contract_number: member.contractNo,
    type: 'vollversicherung',
    start_date: coverStart,
  });
  const insured = await api.createInsured(contract.id, {
    person_id: person.id,
    kvnr: member.kvnr,
    bre_structure: breLadder(member.streakStart ?? `${CURRENT_YEAR - 1}-01-01`),
    components: [
      {
        kind: 'kranken',
        tariff_name: member.tariff,
        self_retention: member.sb,
        included_benefits: member.benefits,
        premiums: premium(member.premium, coverStart),
      },
    ],
    ...(member.coverDated ? { start_date: coverStart } : {}),
  });
  return { person, contract, insured };
}

/** A geprüfte invoice over one compliant GOÄ line, treated on the invoice date. */
async function seedReviewedInvoice(
  api: SeedApi,
  insuredPersonId: string,
  line: {
    date: string;
    number: string;
    provider: string;
    providerType: 'arzt' | 'krankenhaus';
    ziffer: string;
    description: string;
    base: number;
    charged: number;
  },
) {
  const invoice = await api.createInvoice({
    insured_person_id: insuredPersonId,
    invoice_date: line.date,
    invoice_number: line.number,
    provider_name: line.provider,
    provider_type: line.providerType,
    total_amount: line.charged,
    positions: [
      goaePosition({
        goae_number: line.ziffer,
        description: line.description,
        base_amount: line.base,
        charged_amount: line.charged,
        treatment_date: line.date,
      }),
    ],
  });
  await api.markReviewed(invoice.id);
  return invoice;
}

/**
 * `baseline` — one household member, one Vertrag, one geprüfte but still unpaid
 * invoice with a compliant and a flagged GOÄ position. The year's reimbursable
 * sum stays far below the Selbstbehalt, so submitting is inconsequential.
 */
async function seedBaseline(api: SeedApi) {
  const { person, contract, insured } = await seedMember(api, {
    name: MUSTERMANN_MAX.name,
    birthDate: MUSTERMANN_MAX.birth_date,
    insurer: MUSTERMANN_INSURER,
    contractNo: 'KV-1001',
    yearsAgo: 3,
    kvnr: 'A100000001',
    tariff: 'BasisKomfort',
    premium: 400,
    sb: 600,
    benefits: fullCover('ambulant', 'stationaer'),
    coverDated: true,
  });

  const invoice = await api.createInvoice({
    insured_person_id: insured.id,
    invoice_date: thisYear('01-15'),
    payment_due_date: thisYear('12-15'),
    invoice_number: 'R-1001',
    provider_name: 'Praxis Dr. Nowak',
    provider_type: 'arzt',
    total_amount: 27.03,
    positions: [
      goaePosition({
        ...MUSTERMANN_BERATUNG,
        description: 'Beratung',
        treatment_date: thisYear('01-15'),
      }),
      {
        goae_number: '0005',
        goae_category: 'GOÄ',
        benefit_category: 'ambulant',
        description: 'Symptombezogene Untersuchung',
        multiplier: 3.5,
        base_amount: 4.66,
        charged_amount: 16.31,
        treatment_date: thisYear('01-15'),
        // Over the §5 GOÄ limit for personal services — nothing reimbursable.
        eligible_amount: null,
        is_valid: false,
        flag_reason: STEIGERUNG_FLAG_REASON,
      },
    ],
  });
  await api.markReviewed(invoice.id, 'GOÄ-Prüfung abgeschlossen');

  const today: TodayFacts = {
    // The flagged position is a question to the practice first, so nothing is payable yet.
    summary: '1 Aufgabe',
    tasks: [{ provider: 'Praxis Dr. Nowak', reason: '1 Auffälligkeit', action: 'Klären' }],
    waiting: [],
    outlooks: [{ person: 'Max Mustermann', text: /^noch nicht, es fehlen/ }],
  };

  return { person, contract, insured, invoice, today };
}

/**
 * `familie_zwei_vertraege` — three versicherte Personen across two Verträge, with
 * payment and submission in different combinations (offen / bezahlt+eingereicht /
 * bezahlt). One member is far over the Einreich-Schwelle and must therefore sort
 * to the top of the start page's person list (issue #261).
 */
async function seedFamilieZweiVertraege(api: SeedApi) {
  const erika = await api.createPerson(MUSTERMANN_ERIKA);
  const lena = await api.createPerson(MUSTERMANN_LENA);
  const jonas = await api.createPerson(MUSTERMANN_JONAS);

  const familienvertrag = await api.createContract({
    policyholder_id: erika.id,
    insurer_name: MUSTERMANN_INSURER,
    contract_number: 'KV-2001',
    type: 'vollversicherung',
    start_date: `${CURRENT_YEAR - 4}-01-01`,
  });
  const partnervertrag = await api.createContract({
    policyholder_id: jonas.id,
    insurer_name: 'Allianz',
    contract_number: 'KV-2002',
    type: 'vollversicherung',
    start_date: `${CURRENT_YEAR - 2}-01-01`,
  });

  const insuredErika = await api.createInsured(familienvertrag.id, {
    person_id: erika.id,
    kvnr: 'A200000001',
    bre_structure: breLadder(`${CURRENT_YEAR - 1}-01-01`),
    components: [
      {
        ...MUSTERMANN_ERIKA_COVER,
        tariff_name: 'FamilieKomfort',
        included_benefits: fullCover('ambulant', 'stationaer', 'zahnbehandlung'),
      },
    ],
  });
  const insuredLena = await api.createInsured(familienvertrag.id, {
    person_id: lena.id,
    kvnr: 'A200000002',
    bre_structure: breLadder(`${CURRENT_YEAR - 1}-01-01`),
    components: [
      {
        ...MUSTERMANN_LENA_COVER,
        self_retention: 200,
        included_benefits: fullCover('ambulant'),
      },
    ],
  });
  // Low premium ⇒ a small BRE ladder ⇒ a low Einreich-Schwelle, which the
  // invoice below clears by a wide margin.
  const insuredJonas = await api.createInsured(partnervertrag.id, {
    person_id: jonas.id,
    kvnr: 'A200000003',
    bre_structure: breLadder(`${CURRENT_YEAR - 1}-01-01`),
    components: [
      {
        kind: 'kranken',
        tariff_name: 'PartnerBasis',
        self_retention: 300,
        included_benefits: fullCover('ambulant', 'stationaer'),
        premiums: premium(100),
      },
    ],
  });

  // Erika: nur geprüft → zählt als offene Rechnung.
  const invoiceErika = await seedReviewedInvoice(api, insuredErika.id, {
    date: thisYear('02-10'),
    number: 'R-2001',
    provider: 'Praxis Dr. Müller',
    providerType: 'arzt',
    ziffer: '0003',
    description: 'Eingehende Beratung',
    base: 35.87,
    charged: 82.5,
  });

  // Lena: bezahlt und eingereicht, aber noch nicht erstattet → ausstehende Einreichung.
  const invoiceLena = await seedReviewedInvoice(api, insuredLena.id, {
    date: thisYear('03-05'),
    number: 'R-2002',
    provider: 'Kinderarztpraxis Sonne',
    providerType: 'arzt',
    ziffer: '0001',
    description: 'Beratung',
    base: 19.96,
    charged: 45.9,
  });
  await api.markPaid(invoiceLena.id, thisYear('03-12'));
  await api.submit(invoiceLena.id, { submitted_via: 'app', expected_refund: 45.9 });

  // Jonas: bezahlt, nicht eingereicht — und weit über der Einreich-Schwelle.
  const invoiceJonas = await seedReviewedInvoice(api, insuredJonas.id, {
    date: thisYear('04-02'),
    number: 'R-2003',
    provider: 'Klinik am Park',
    providerType: 'krankenhaus',
    ziffer: '0034',
    description: 'Erörterung und Behandlungsplan',
    base: 1739.13,
    charged: 4000,
  });
  await api.markPaid(invoiceJonas.id, thisYear('04-10'));

  const today: TodayFacts = {
    summary: /^2 Aufgaben · 82,50\s€ zu bezahlen$/,
    tasks: [
      { provider: 'Praxis Dr. Müller', reason: /fällig/, action: 'Ist bezahlt' },
      { provider: 'Klinik am Park', reason: 'Einreichen lohnt sich', action: 'Einreichen' },
    ],
    waiting: [
      { provider: 'Kinderarztpraxis Sonne', reason: 'Abrechnung offen', action: 'Eintragen' },
    ],
    outlooks: [
      { person: 'Jonas Mustermann', text: /^ja$/ },
      { person: 'Erika Mustermann', text: /^noch nicht, es fehlen/ },
      { person: 'Lena Mustermann', text: 'Abrechnung offen' },
    ],
  };

  return {
    persons: { erika, lena, jonas },
    contracts: { familienvertrag, partnervertrag },
    insured: { erika: insuredErika, lena: insuredLena, jonas: insuredJonas },
    invoices: { erika: invoiceErika, lena: invoiceLena, jonas: invoiceJonas },
    today,
  };
}

/**
 * `sb_erreicht` — the year's reimbursable sum has passed the Selbstbehalt but not
 * the Einreich-Schwelle `S + NPV(ΔBRE)`: a high premium makes the BRE at stake
 * outweigh the extra reimbursement, so self-paying still wins.
 */
async function seedSbErreicht(api: SeedApi) {
  // S = 200 against a 500 €/month premium: the three-tier ladder is worth several
  // hundred Euro, so the threshold sits far above the 300 € seeded below.
  const { person, contract, insured } = await seedMember(api, {
    name: 'Sofia Reiter',
    birthDate: '1978-04-22',
    insurer: 'Debeka',
    contractNo: 'KV-3001',
    yearsAgo: 5,
    kvnr: 'A300000001',
    tariff: 'PremiumSchwelle',
    premium: 500,
    sb: 200,
    benefits: fullCover('ambulant'),
  });

  const invoice = await seedReviewedInvoice(api, insured.id, {
    date: thisYear('05-20'),
    number: 'R-3001',
    provider: 'Praxis Dr. Hoffmann',
    providerType: 'arzt',
    ziffer: '0007',
    description: 'Vollständige körperliche Untersuchung',
    base: 130.43,
    charged: 300,
  });

  const today: TodayFacts = {
    summary: /^1 Aufgabe · 300,00\s€ zu bezahlen$/,
    tasks: [{ provider: 'Praxis Dr. Hoffmann', reason: /fällig/, action: 'Ist bezahlt' }],
    waiting: [],
    outlooks: [{ person: 'Sofia Reiter', text: /^noch nicht, es fehlen/ }],
  };

  return { person, contract, insured, invoice, today };
}

/**
 * `ueber_schwelle` — the year's reimbursable sum across several invoices clears
 * `S + NPV(ΔBRE)`, so the Günstigerprüfung says einreichen.
 */
async function seedUeberSchwelle(api: SeedApi) {
  const { person, contract, insured } = await seedMember(api, {
    name: 'Tobias Frank',
    birthDate: '1969-08-08',
    insurer: 'Barmenia',
    contractNo: 'KV-4001',
    yearsAgo: 6,
    kvnr: 'A400000001',
    tariff: 'SchwelleGerissen',
    premium: 120,
    sb: 500,
    benefits: fullCover('ambulant', 'stationaer'),
  });

  const first = await seedReviewedInvoice(api, insured.id, {
    date: thisYear('02-01'),
    number: 'R-4001',
    provider: 'Radiologie Zentrum',
    providerType: 'arzt',
    ziffer: '5370',
    description: 'Computertomographie',
    base: 782.61,
    charged: 1800,
  });
  const second = await seedReviewedInvoice(api, insured.id, {
    date: thisYear('06-11'),
    number: 'R-4002',
    provider: 'Klinik Nordlicht',
    providerType: 'krankenhaus',
    ziffer: '2800',
    description: 'Operativer Eingriff',
    base: 1478.26,
    charged: 3400,
  });

  const today: TodayFacts = {
    summary: /^2 Aufgaben · 5\.200,00\s€ zu bezahlen$/,
    // Paying comes before submitting, even where submitting pays off.
    tasks: [
      { provider: 'Radiologie Zentrum', reason: /fällig/, action: 'Ist bezahlt' },
      { provider: 'Klinik Nordlicht', reason: /fällig/, action: 'Ist bezahlt' },
    ],
    waiting: [],
    outlooks: [{ person: 'Tobias Frank', text: /^ja$/ }],
  };

  return {
    person,
    contract,
    insured,
    invoices: [first, second],
    /** Σ eligible for the current Leistungsjahr — the radar's `R_Y`. */
    R_Y: 5200,
    today,
  };
}

/**
 * `staffel_zwei_leistungsjahre` — a Zahnersatz tariff with a Schwellen-Staffel
 * (80 % up to 500 €, 50 % above) and a GOZ invoice whose positions fall into two
 * Leistungsjahre; already submitted and reimbursed. Covers the erstattet track,
 * the per-Leistungsjahr roll-up (`/api/stats/positions/:id`, #239) and the
 * "Staffel gerissen" Ampel — the realised reimbursement exceeds the Selbstbehalt.
 */
async function seedStaffelZweiLeistungsjahre(api: SeedApi) {
  const { person, contract, insured } = await seedMember(api, {
    name: 'Miriam Kraus',
    birthDate: '1974-02-19',
    insurer: 'Signal Iduna',
    contractNo: 'KV-5001',
    yearsAgo: 8,
    kvnr: 'A500000001',
    tariff: 'ZahnStaffel',
    premium: 380,
    sb: 400,
    streakStart: `${CURRENT_YEAR - 2}-01-01`,
    benefits: {
      benefits: [
        ...fullCover('ambulant').benefits,
        // Schwellen-Staffel: 80 % bis 500 €, darüber 50 %.
        {
          category: 'zahnersatz',
          waiting_period_months: 8,
          tiers: [
            { up_to: 500, pct: 80 },
            { up_to: null, pct: 50 },
          ],
        },
      ],
    },
  });

  const invoice = await api.createInvoice({
    insured_person_id: insured.id,
    invoice_date: thisYear('01-20'),
    invoice_number: 'R-5001',
    provider_name: 'Zahnarztpraxis Dr. Weber',
    provider_type: 'zahnarzt',
    total_amount: 2000,
    positions: [
      {
        goae_number: '0040',
        goae_category: 'GOZ',
        benefit_category: 'zahnersatz',
        description: 'Befundaufnahme und Beratung',
        multiplier: 2.3,
        base_amount: 173.91,
        charged_amount: 400,
        // Leistungsjahr CURRENT_YEAR − 1.
        treatment_date: lastYear('11-08'),
        eligible_amount: 320,
        is_valid: true,
      },
      {
        goae_number: '2060',
        goae_category: 'GOZ',
        benefit_category: 'zahnersatz',
        description: 'Versorgung eines Zahnes mit einer Vollkrone',
        multiplier: 2.3,
        base_amount: 695.65,
        charged_amount: 1600,
        // Leistungsjahr CURRENT_YEAR.
        treatment_date: thisYear('01-20'),
        eligible_amount: 1000,
        is_valid: true,
      },
    ],
  });
  await api.markReviewed(invoice.id);
  await api.markPaid(invoice.id, thisYear('01-25'));
  await api.submit(invoice.id, { submitted_via: 'post', expected_refund: 1320 });

  // Refunds are recorded per position id, so read the persisted lines back rather
  // than assuming the server returns them in insertion order.
  const persisted = await api.getInvoice(invoice.id);
  const positionId = (goaeNumber: string): string => {
    const match = persisted.positions.find((p) => p.goae_number === goaeNumber);
    if (!match) throw new Error(`Seeded position ${goaeNumber} missing from the invoice`);
    return match.id;
  };
  await api.recordRefund(
    invoice.id,
    [
      { id: positionId('0040'), refund_amount: 320 },
      { id: positionId('2060'), refund_amount: 1000 },
    ],
    thisYear('02-14'),
  );

  const today: TodayFacts = {
    summary: 'Gerade ist nichts zu tun.',
    tasks: [],
    waiting: [],
    outlooks: [{ person: 'Miriam Kraus', text: 'ja, Selbstbehalt aufgebraucht' }],
  };

  return {
    person,
    contract,
    insured,
    invoice: await api.getInvoice(invoice.id),
    /**
     * Selbstbehalt 400 € per Leistungsjahr: last year's 320 € stay below it, of this
     * year's 1.000 € the insurer pays out 600 €. Self-borne: 2.000 − 600.
     */
    payoutAmount: 600,
    selfPaidAmount: 1400,
    today,
  };
}

export const scenarios = {
  baseline: seedBaseline,
  familie_zwei_vertraege: seedFamilieZweiVertraege,
  sb_erreicht: seedSbErreicht,
  ueber_schwelle: seedUeberSchwelle,
  staffel_zwei_leistungsjahre: seedStaffelZweiLeistungsjahre,
} as const;

export type ScenarioName = keyof typeof scenarios;

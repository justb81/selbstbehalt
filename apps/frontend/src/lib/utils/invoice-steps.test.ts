// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  breLadder,
  insuredPerson,
  invoice as baseInvoice,
  position,
  premium,
  STEIGERUNG_FLAG_REASON,
} from '@selbstbehalt/shared/testing';
import type {
  InsuredPerson,
  InvoicePosition,
  InvoiceStatus,
  InvoiceWithPositions,
  Submission,
} from '@selbstbehalt/shared';

import { buildInvoiceSteps, type InvoiceStepId, type InvoiceStepsInput } from './invoice-steps';
import { createRadarLookup } from './today-tasks';

const ASOF = '2026-06-10';
const RADAR = { discountRate: 0.03, claimFreeProbability: 1, asOf: ASOF };

type InvoiceOver = Omit<Partial<InvoiceWithPositions>, 'status'> & {
  status?: Partial<InvoiceStatus>;
};

/** A checked invoice over 100 €, due on 1 July. */
function invoice({ status, positions, ...over }: InvoiceOver = {}): InvoiceWithPositions {
  return {
    ...baseInvoice({
      invoice_date: '2026-06-01',
      payment_due_date: '2026-07-01',
      eligible_amount: 100,
      ...over,
      status: { review: 'geprüft', ...status },
    }),
    positions: positions ?? [line()],
  };
}

const line = (over: Partial<InvoicePosition> = {}) =>
  position({
    treatment_date: '2026-05-20',
    charged_amount: 100,
    eligible_amount: 100,
    refund_amount: null,
    ...over,
  });

const flagged = line({ is_valid: false, flag_reason: STEIGERUNG_FLAG_REASON });
const paid = { payment: 'bezahlt', paid_on: '2026-06-05' } as const;

/** Submitting pays off as soon as the Selbstbehalt of `self_retention` is passed. */
const person = (self_retention: number, bre_structure: InsuredPerson['bre_structure'] = null) =>
  insuredPerson({ bre_structure, cover: { self_retention, premiums: premium(400) } });

const submission = (over: Partial<Submission> = {}): Submission => ({
  id: 'sub-1',
  invoice_id: 'inv-1',
  submitted_at: '2026-06-06T10:00:00.000Z',
  submitted_via: 'app',
  expected_refund: 100,
  refund_date: null,
  ...over,
});

function build(
  inv: InvoiceWithPositions,
  {
    insured = person(300),
    ...over
  }: Partial<InvoiceStepsInput> & { insured?: InsuredPerson | null } = {},
) {
  const result = buildInvoiceSteps({
    invoice: inv,
    submission: null,
    dueOptions: { leadDays: 7, termDays: 30, asOf: ASOF },
    radarOf: createRadarLookup(insured ? [insured] : [], [inv], RADAR),
    awaitingOther: false,
    ...over,
  });
  return {
    ...result,
    step: (id: InvoiceStepId) => result.steps.find((step) => step.id === id),
  };
}

describe('buildInvoiceSteps — the way of an invoice', () => {
  it('starts with the check and offers nothing else', () => {
    const { steps, primary } = build(invoice({ status: { review: 'neu' } }));
    expect(steps.map((step) => step.title)).toEqual([
      'Nicht geprüft',
      'Nicht bezahlt',
      'Nicht eingereicht',
      'Nicht abgerechnet',
    ]);
    expect(steps.every((step) => step.button === null && !step.done)).toBe(true);
    expect(primary).toEqual({ action: 'pruefen', label: 'Als geprüft markieren' });
  });

  it('then asks for the payment and names the deadline', () => {
    const { step, primary } = build(invoice());
    expect(step('pruefung')).toMatchObject({ title: 'Geprüft', done: true });
    expect(step('pruefung')!.detail.text).toBe('Keine Auffälligkeiten');
    expect(step('zahlung')!.detail).toEqual({ text: 'fällig am 01.07.2026', tone: 'muted' });
    expect(primary).toEqual({ action: 'bezahlen', label: 'Als bezahlt markieren' });
    // The main button already does it.
    expect(step('zahlung')!.button).toBeNull();
  });

  it('starts with the transfer once the account is known', () => {
    const iban = 'DE89370400440532013000';
    expect(build(invoice({ iban })).primary).toEqual({ action: 'bezahlen', label: 'Überweisen' });
    const { step } = build(invoice({ iban, positions: [flagged] }));
    expect(step('zahlung')!.button).toEqual({ action: 'bezahlen', label: 'Überweisen' });
  });

  it('says when the deadline is only assumed', () => {
    const { step } = build(invoice({ payment_due_date: null, invoice_date: '2026-05-20' }));
    expect(step('zahlung')!.detail.text).toBe('fällig am 19.06.2026 (Standardfrist)');
  });

  it('waits for the statement after submitting', () => {
    const { step, primary } = build(invoice({ status: { ...paid, submission: 'eingereicht' } }), {
      submission: submission(),
    });
    expect(step('zahlung')!.detail.text).toBe('Am 05.06.2026');
    expect(step('einreichung')).toMatchObject({
      title: 'Eingereicht',
      done: true,
      detail: { text: 'Am 06.06.2026 über die App der Kasse' },
      button: { action: 'einreichen', label: 'Ändern' },
    });
    expect(step('abrechnung')!.detail.text).toBe('Abrechnung der Kasse steht aus');
    expect(primary).toEqual({ action: 'abrechnen', label: 'Abrechnung eintragen' });
  });

  it('lets the statement come before the payment', () => {
    const { step, primary } = build(invoice({ status: { submission: 'eingereicht' } }), {
      submission: submission({ submitted_via: 'post' }),
    });
    expect(primary!.action).toBe('bezahlen');
    expect(step('einreichung')!.detail.text).toBe('Am 06.06.2026 per Post');
    expect(step('abrechnung')!.button).toEqual({ action: 'abrechnen', label: 'Eintragen' });
  });

  it.each([undefined, null, submission({ submitted_at: null, submitted_via: null })])(
    'says so when it is not known how it was submitted',
    (recorded) => {
      const { step } = build(invoice({ status: { submission: 'eingereicht' } }), {
        submission: recorded,
      });
      expect(step('einreichung')!.detail.text).toBe('Datum nicht bekannt');
    },
  );

  it('has nothing left to do once the invoice is settled', () => {
    const { step, primary } = build(
      invoice({
        status: { ...paid, submission: 'erstattet' },
        self_paid_amount: 40,
        positions: [line({ refund_amount: 90 })],
      }),
      { submission: submission({ refund_date: '2026-06-09' }) },
    );
    expect(primary).toBeNull();
    expect(step('einreichung')!.button).toBeNull();
    expect(step('abrechnung')).toMatchObject({
      title: 'Abgerechnet',
      done: true,
      detail: { text: 'Am 09.06.2026, 60,00\u00a0€ ausgezahlt', tone: 'muted' },
      button: { action: 'abrechnen', label: 'Ändern' },
    });
  });

  it.each([
    [90, 'vom Selbstbehalt abgezogen', 'muted'],
    [0, 'komplett abgelehnt', 'warning'],
  ] as const)('tells apart why nothing was paid out (%s € recognised)', (refund, text, tone) => {
    const { step } = build(
      invoice({
        status: { ...paid, submission: 'erstattet' },
        self_paid_amount: 100,
        positions: [line({ refund_amount: refund })],
      }),
    );
    expect(step('abrechnung')!.detail).toEqual({ text, tone });
  });
});

describe('buildInvoiceSteps — a scheduled transfer', () => {
  it('counts as paid', () => {
    const { step } = build(invoice({ status: { payment: 'bezahlt', paid_on: '2026-06-28' } }));
    expect(step('zahlung')).toMatchObject({
      title: 'Überweisung terminiert',
      done: true,
      detail: { text: 'Für den 28.06.2026', tone: 'muted' },
    });
  });

  it('warns when it comes too late, and still takes the statement', () => {
    const { step, primary } = build(
      invoice({
        status: { payment: 'bezahlt', paid_on: '2026-07-05', submission: 'eingereicht' },
      }),
      { submission: submission() },
    );
    expect(step('zahlung')!.detail).toEqual({
      text: 'Für den 05.07.2026, fällig am 01.07.2026',
      tone: 'warning',
    });
    expect(primary!.action).toBe('abrechnen');
  });
});

describe('buildInvoiceSteps — Klärung', () => {
  const clarifying = (status: Partial<InvoiceStatus>, positions = [flagged]) =>
    build(invoice({ status, positions }));

  it('comes before the payment as long as nobody has asked', () => {
    const { step, primary } = clarifying({});
    expect(step('pruefung')!.detail.text).toBe('1 Auffälligkeit');
    expect(step('klaerung')).toMatchObject({ title: 'Nicht geklärt', done: false, button: null });
    expect(primary).toEqual({ action: 'fragen', label: 'Praxis fragen' });
    expect(step('zahlung')!.button).toEqual({ action: 'bezahlen', label: 'Ist bezahlt' });
  });

  it('waits for the answer of the practice', () => {
    const { step, primary } = clarifying({ clarification: 'in_klärung', asked_on: '2026-06-08' });
    expect(step('klaerung')!.detail.text).toBe('Praxis gefragt am 08.06.2026');
    expect(primary).toEqual({ action: 'antwort', label: 'Antwort eintragen' });
  });

  it('keeps asking for the answer once the deadline gets close', () => {
    const { step, primary } = build(
      invoice({
        payment_due_date: '2026-06-12',
        status: { clarification: 'in_klärung' },
        positions: [flagged],
      }),
    );
    expect(step('klaerung')!.detail.text).toBe('Praxis gefragt');
    expect(primary!.action).toBe('antwort');
  });

  it.each([
    ['geklärt', 'Geklärt'],
    ['strittig', 'Strittig'],
  ] as const)('goes on to the payment when it is %s', (clarification, title) => {
    const { step, primary } = clarifying({ clarification });
    expect(step('klaerung')).toMatchObject({
      title,
      done: true,
      button: { action: 'fragen', label: 'Erneut fragen' },
    });
    expect(primary!.action).toBe('bezahlen');
  });

  it('has nothing to ask again when a corrected invoice took the finding away', () => {
    expect(clarifying({ clarification: 'geklärt' }, [line()]).step('klaerung')!.button).toBeNull();
  });
});

describe('buildInvoiceSteps — does submitting pay off?', () => {
  const outlook = (
    inv: InvoiceWithPositions,
    options?: Parameters<typeof build>[1],
  ): [string, string | undefined, string | undefined] => {
    const { step, primary } = build(inv, options);
    const { detail, button } = step('einreichung')!;
    return [detail.text, button?.label, primary?.label];
  };

  it('makes it the next step when it does', () => {
    expect(outlook(invoice({ status: paid }), { insured: person(50) })).toEqual([
      'Einreichen lohnt sich',
      undefined,
      'Einreichen',
    ]);
  });

  it('offers it next to the payment', () => {
    expect(outlook(invoice(), { insured: person(50) })).toEqual([
      'Einreichen lohnt sich',
      'Einreichen',
      'Als bezahlt markieren',
    ]);
  });

  it('names what is missing when it does not', () => {
    expect(outlook(invoice({ status: paid }))).toEqual([
      'Lohnt sich noch nicht, es fehlen 200,00\u00a0€',
      'Ansehen',
      undefined,
    ]);
  });

  it('counts the lost premium refund in', () => {
    const [text] = outlook(invoice({ status: paid }), {
      insured: person(50, breLadder('2025-01-01', 1)),
    });
    expect(text).toMatch(/^Lohnt sich noch nicht, es fehlen/);
  });

  it('knows that the Selbstbehalt is already used up', () => {
    const inv = invoice({ status: paid });
    const settled: InvoiceWithPositions = {
      ...invoice({ id: 'inv-2', status: { ...paid, submission: 'erstattet' } }),
      positions: [line({ refund_amount: 400 })],
    };
    expect(
      outlook(inv, { radarOf: createRadarLookup([person(300)], [inv, settled], RADAR) }),
    ).toEqual(['Selbstbehalt schon aufgebraucht', undefined, 'Einreichen']);
  });

  it.each([
    [
      'another statement is outstanding',
      {},
      { awaitingOther: true },
      'Eine andere Abrechnung ist noch offen',
    ],
    ['the tariff is unknown', { eligible_amount: null }, {}, 'Die Erstattung ist nicht bekannt'],
    ['the person did not load', {}, { insured: null }, 'Ob es sich lohnt, ist nicht bekannt'],
  ])('does not judge when %s', (_, over, options, text) => {
    expect(outlook(invoice({ ...over, status: paid }), options)).toEqual([
      text,
      'Ansehen',
      undefined,
    ]);
  });

  it('expects no statement where the tariff pays nothing', () => {
    const inv = invoice({
      status: paid,
      eligible_amount: 0,
      positions: [line({ eligible_amount: 0 })],
    });
    expect(outlook(inv)).toEqual(['Der Tarif erstattet hierfür nichts', 'Ansehen', undefined]);
    expect(build(inv).step('abrechnung')).toBeUndefined();
  });
});

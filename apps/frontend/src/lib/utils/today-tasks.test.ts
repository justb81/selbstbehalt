// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type {
  InsuredPerson,
  InvoicePosition,
  InvoiceStatus,
  InvoiceWithPositions,
} from '@selbstbehalt/shared';
import { breLadder, insuredPerson, invoiceStatus, premium } from '@selbstbehalt/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  awaitsSettlement,
  buildTodayOverview,
  createRadarLookup,
  leadsToSubmission,
  referenceLeistungsjahr,
  submissionOutlook,
  taskReasons,
  taskTitle,
  waitingReason,
  type TodayTask,
} from './today-tasks';

const ASOF = '2026-06-10';
const DUE = { leadDays: 7, termDays: 30, asOf: ASOF };
const RADAR = { discountRate: 0.03, claimFreeProbability: 1, asOf: ASOF };
const FLAG = 'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOÄ).';

const position = (over: Partial<InvoicePosition> = {}): InvoicePosition =>
  ({
    id: 'pos',
    invoice_id: 'inv',
    goae_number: '1',
    goae_category: 'GOÄ',
    treatment_date: '2026-05-20',
    charged_amount: 100,
    eligible_amount: 100,
    refund_amount: null,
    is_valid: true,
    flag_reason: null,
    ...over,
  }) as InvoicePosition;

type InvoiceOver = Omit<Partial<InvoiceWithPositions>, 'status'> & {
  status?: Partial<InvoiceStatus>;
};

function invoice(id: string, { status, ...over }: InvoiceOver = {}): InvoiceWithPositions {
  return {
    id,
    created_at: '2026-06-01T10:00:00Z',
    insured_person_id: 'anna',
    invoice_date: '2026-06-01',
    payment_due_date: '2026-07-01',
    invoice_number: null,
    provider_id: `prov-${id}`,
    provider_name: `Praxis ${id}`,
    billing_service_id: null,
    provider_type: 'arzt',
    total_amount: 100,
    eligible_amount: 100,
    self_paid_amount: 100,
    file_path: null,
    ocr_raw: null,
    notes: null,
    positions: [position()],
    ...over,
    status: invoiceStatus({ review: 'geprüft', ...status }),
  };
}

const paid = { payment: 'bezahlt', paid_on: '2026-06-05' } as const;

/** One leistungsfreies Jahr pays one premium, so the ladder is worth a few hundred Euro. */
const person = (over: Parameters<typeof insuredPerson>[0] = {}) =>
  insuredPerson({
    id: 'anna',
    person_name: 'Anna',
    bre_structure: breLadder('2025-01-01', 1),
    ...over,
    cover: { self_retention: 300, premiums: premium(400), ...over.cover },
  });

function overview(
  invoices: InvoiceWithPositions[],
  {
    persons = [person()],
    due = DUE,
  }: { persons?: InsuredPerson[]; due?: Partial<typeof DUE> } = {},
) {
  return buildTodayOverview(
    invoices,
    { ...DUE, ...due },
    createRadarLookup(persons, invoices, RADAR),
  );
}

/** The single task of a single invoice. */
function onlyTask(inv: InvoiceWithPositions, options?: Parameters<typeof overview>[1]): TodayTask {
  const { tasks } = overview([inv], options);
  expect(tasks).toHaveLength(1);
  return tasks[0]!;
}

const texts = (task: TodayTask) => taskReasons(task).map((reason) => reason.text);

describe('buildTodayOverview — one next step per invoice', () => {
  it('starts with checking a new invoice, flagged or not', () => {
    const flagged = onlyTask(
      invoice('a', {
        status: { review: 'neu' },
        positions: [position({ is_valid: false, flag_reason: FLAG })],
      }),
    );
    expect(flagged.step).toBe('pruefen');
    expect(taskReasons(flagged)).toEqual([{ text: '1 Auffälligkeit', tone: 'warning' }]);
    expect(taskTitle(flagged)).toBe('Rechnung von Praxis a prüfen');

    const clean = onlyTask(invoice('a', { status: { review: 'neu' } }));
    expect(texts(clean)).toEqual(['noch nicht geprüft']);
  });

  it('names a pressing Zahlungsziel already while checking', () => {
    const task = onlyTask(
      invoice('a', { status: { review: 'neu' }, payment_due_date: '2026-06-09' }),
    );
    expect(texts(task)).toEqual(['noch nicht geprüft', 'seit 1 Tag fällig']);
  });

  it('asks the practice before paying a flagged invoice', () => {
    const flagged = invoice('a', {
      positions: [
        position({ is_valid: false, flag_reason: FLAG }),
        position({ is_valid: false, flag_reason: 'Etwas anderes stimmt nicht.' }),
      ],
    });
    const task = onlyTask(flagged);
    expect(task.step).toBe('klaeren');
    expect(texts(task)).toEqual(['2 Auffälligkeiten']);
    expect(taskTitle(task)).toBe('Auffälligkeit mit Praxis a klären');
  });

  it.each(['geklärt', 'strittig'] as const)('pays once the question is %s', (clarification) => {
    const task = onlyTask(
      invoice('a', {
        status: { clarification },
        positions: [position({ is_valid: false, flag_reason: FLAG })],
      }),
    );
    expect(task.step).toBe('bezahlen');
  });

  it('waits for the practice until the payment reminder starts', () => {
    const asked = { clarification: 'in_klärung', asked_on: '2026-06-08' } as const;

    const early = overview([invoice('a', { status: asked, payment_due_date: '2026-06-18' })]);
    expect(early.tasks).toEqual([]);
    expect(early.waiting.map(waitingReason)).toEqual([
      { text: 'Praxis gefragt am 08.06.2026', tone: 'muted' },
    ]);

    const late = onlyTask(invoice('a', { status: asked, payment_due_date: '2026-06-17' }));
    expect(late.step).toBe('klaeren');
    expect(texts(late)).toEqual(['Antwort der Praxis steht aus', 'fällig in 7 Tagen']);
    expect(taskTitle(late)).toBe('Bei Praxis a nachhaken');
  });

  it('keeps waiting for the practice when the invoice is paid or reminders are off', () => {
    const asked = { clarification: 'in_klärung' } as const;
    const alreadyPaid = overview([invoice('a', { status: { ...asked, ...paid } })]);
    expect(alreadyPaid.waiting.map(waitingReason)).toEqual([
      { text: 'Praxis gefragt', tone: 'muted' },
    ]);

    const remindersOff = buildTodayOverview(
      [invoice('a', { status: asked, payment_due_date: '2026-06-01' })],
      { ...DUE, leadDays: null },
      () => null,
    );
    expect(remindersOff.tasks).toEqual([]);
    expect(remindersOff.waiting).toHaveLength(1);
  });

  it('words the Zahlungsziel by urgency', () => {
    const reason = (payment_due_date: string) =>
      taskReasons(onlyTask(invoice('a', { payment_due_date })));
    expect(reason('2026-06-08')).toEqual([{ text: 'seit 2 Tagen fällig', tone: 'danger' }]);
    expect(reason('2026-06-10')).toEqual([{ text: 'heute fällig', tone: 'warning' }]);
    expect(reason('2026-06-11')).toEqual([{ text: 'fällig in 1 Tag', tone: 'warning' }]);
    expect(reason('2026-07-01')).toEqual([{ text: 'fällig am 01.07.2026', tone: 'muted' }]);
  });

  it('still asks to pay an invoice the insurer has already settled', () => {
    const task = onlyTask(invoice('a', { status: { submission: 'erstattet' } }));
    expect(task.step).toBe('bezahlen');
    expect(taskTitle(task)).toBe('Praxis a bezahlen');
  });

  it('is done with a paid and reimbursed invoice', () => {
    const done = overview([invoice('a', { status: { ...paid, submission: 'erstattet' } })]);
    expect(done).toEqual({ tasks: [], waiting: [], payableTotal: 0 });
  });
});

describe('buildTodayOverview — submitting', () => {
  const paidInvoice = (eligible: number, over: InvoiceOver = {}) =>
    invoice('a', {
      status: paid,
      total_amount: eligible,
      eligible_amount: eligible,
      positions: [position({ charged_amount: eligible, eligible_amount: eligible })],
      ...over,
    });

  it('is no task below the Selbstbehalt, nor while keeping the invoice is better', () => {
    expect(overview([paidInvoice(200)]).tasks).toEqual([]);
    expect(overview([paidInvoice(400)]).tasks).toEqual([]);
  });

  it('is a task once the Einreich-Schwelle is passed', () => {
    const task = onlyTask(paidInvoice(5000));
    expect(task.step).toBe('einreichen');
    expect(taskReasons(task)).toEqual([{ text: 'Einreichen lohnt sich', tone: 'positive' }]);
    expect(taskTitle(task)).toBe('Rechnung von Praxis a einreichen');
  });

  it('is a task for every further invoice once the Selbstbehalt is used up', () => {
    const settled = invoice('b', {
      status: { ...paid, submission: 'erstattet' },
      positions: [position({ refund_amount: 500 })],
    });
    const { tasks } = overview([paidInvoice(50), settled]);
    expect(tasks.map((t) => t.invoice.id)).toEqual(['a']);
    expect(texts(tasks[0]!)).toEqual(['Selbstbehalt schon aufgebraucht']);
  });

  it('judges an older invoice by its own Leistungsjahr', () => {
    const lastYear = paidInvoice(5000, {
      positions: [
        position({ treatment_date: '2025-11-03', charged_amount: 5000, eligible_amount: 5000 }),
      ],
    });
    const thisYear = invoice('b', { status: paid });
    const { tasks } = overview([lastYear, thisYear]);
    expect(tasks.map((t) => t.invoice.id)).toEqual(['a']);
  });

  it('is never suggested where the tariff reimburses nothing or is unknown', () => {
    const nothing = paidInvoice(5000, { eligible_amount: 0 });
    expect(overview([nothing]).tasks).toEqual([]);
    expect(overview([paidInvoice(5000)], { persons: [] }).tasks).toEqual([]);
  });

  it('waits for the insurer after submitting', () => {
    const { tasks, waiting } = overview([
      paidInvoice(5000, { status: { ...paid, submission: 'eingereicht' } }),
    ]);
    expect(tasks).toEqual([]);
    expect(waiting.map(waitingReason)).toEqual([{ text: 'Abrechnung offen', tone: 'muted' }]);
  });

  it('points out a transfer booked for after the Zahlungsziel, but not a timely one', () => {
    const scheduled = (paid_on: string) =>
      overview([
        invoice('a', { status: { payment: 'bezahlt', paid_on }, payment_due_date: '2026-06-15' }),
      ]);
    expect(scheduled('2026-06-20').waiting.map(waitingReason)).toEqual([
      { text: 'Überweisung erst am 20.06.2026, nach dem Zahlungsziel', tone: 'warning' },
    ]);
    expect(scheduled('2026-06-14').waiting).toEqual([]);
  });
});

describe('buildTodayOverview — order and sum', () => {
  it('sorts unpaid invoices by Zahlungsziel and puts submitting last', () => {
    const big = { status: paid, positions: [position({ eligible_amount: 5000 })] };
    const { tasks } = overview([
      invoice('submit-new', { ...big, invoice_date: '2026-05-02' }),
      invoice('submit-old', { ...big, invoice_date: '2026-05-01' }),
      invoice('later', { payment_due_date: '2026-07-01' }),
      invoice('check', { payment_due_date: '2026-06-20', status: { review: 'neu' } }),
      invoice('overdue', { payment_due_date: '2026-06-01' }),
    ]);
    expect(tasks.map((t) => t.invoice.id)).toEqual([
      'overdue',
      'check',
      'later',
      'submit-old',
      'submit-new',
    ]);
  });

  it('breaks ties by provider, then by id', () => {
    const same = { payment_due_date: '2026-07-01' };
    const { tasks } = overview([
      invoice('3', { ...same, provider_name: 'Zahnarzt' }),
      invoice('2', { ...same, provider_name: 'Augenarzt' }),
      invoice('1', { ...same, provider_name: 'Augenarzt' }),
    ]);
    expect(tasks.map((t) => t.invoice.id)).toEqual(['1', '2', '3']);
  });

  it('lists what waits by who has to act, then by age', () => {
    const { waiting } = overview([
      invoice('insurer-new', {
        invoice_date: '2026-05-02',
        status: { ...paid, submission: 'eingereicht' },
      }),
      invoice('insurer-old', {
        invoice_date: '2026-05-01',
        status: { ...paid, submission: 'eingereicht' },
      }),
      invoice('practice', { status: { clarification: 'in_klärung' } }),
      invoice('transfer', {
        payment_due_date: '2026-06-12',
        status: { payment: 'bezahlt', paid_on: '2026-06-20' },
      }),
    ]);
    expect(waiting.map((w) => w.invoice.id)).toEqual([
      'transfer',
      'practice',
      'insurer-old',
      'insurer-new',
    ]);
  });

  it('adds up only what is ready to be paid', () => {
    const { payableTotal } = overview([
      invoice('a', { total_amount: 185.94 }),
      invoice('b', { total_amount: 21.44 }),
      invoice('c', { total_amount: 120.03, status: { review: 'neu' } }),
    ]);
    expect(payableTotal).toBe(207.38);
  });
});

describe('leadsToSubmission', () => {
  const leads = (inv: InvoiceWithPositions, persons = [person()]) =>
    leadsToSubmission(inv, createRadarLookup(persons, [inv], RADAR));
  const worth = (eligible: number) =>
    invoice('a', { positions: [position({ eligible_amount: eligible })] });

  it('follows the Günstigerprüfung', () => {
    expect(leads(worth(200))).toBe(true); // unter Selbstbehalt: kostet nichts
    expect(leads(worth(400))).toBe(false); // lieber behalten
    expect(leads(worth(5000))).toBe(true);
  });

  it('is off when there is nothing to submit or nothing known', () => {
    expect(leads(invoice('a', { eligible_amount: 0 }))).toBe(false);
    expect(leads(invoice('a', { status: { submission: 'eingereicht' } }))).toBe(false);
    expect(leads(worth(5000), [])).toBe(false);
  });
});

describe('submissionOutlook', () => {
  const outlook = (invoices: InvoiceWithPositions[], over: Parameters<typeof person>[0] = {}) =>
    submissionOutlook(
      createRadarLookup([person(over)], invoices, RADAR)('anna', 2026)!,
      awaitsSettlement(invoices, 'anna', 2026),
    );
  const withEligible = (eligible: number) => [
    invoice('a', { positions: [position({ eligible_amount: eligible })] }),
  ];

  it('says how much is missing, or that it pays off', () => {
    expect(outlook([], { bre_structure: null })).toMatch(/^noch nicht, es fehlen 300,00\s€$/);
    expect(outlook(withEligible(120), { bre_structure: null })).toMatch(/es fehlen 180,00\s€$/);
    expect(outlook(withEligible(5000))).toBe('ja');
  });

  it('has nothing to wait for without a Selbstbehalt', () => {
    expect(outlook([], { bre_structure: null, cover: { self_retention: 0 } })).toBe(
      'ab der ersten Rechnung',
    );
  });

  it('leaves the answer open while the insurer is settling this year', () => {
    const submitted = (treatment_date: string, insured_person_id = 'anna') => [
      invoice('a', {
        insured_person_id,
        status: { ...paid, submission: 'eingereicht' },
        positions: [position({ treatment_date })],
      }),
    ];
    expect(outlook(submitted('2026-05-20'))).toBe('Abrechnung offen');
    expect(outlook(submitted('2025-05-20'))).toMatch(/^noch nicht/);
    expect(outlook(submitted('2026-05-20', 'mia'))).toMatch(/^noch nicht/);
  });

  it('knows when the Selbstbehalt is used up', () => {
    const settled = invoice('a', {
      status: { ...paid, submission: 'erstattet' },
      positions: [position({ refund_amount: 500 })],
    });
    expect(outlook([settled])).toBe('ja, Selbstbehalt aufgebraucht');
  });
});

describe('referenceLeistungsjahr', () => {
  it('takes the year carrying the largest share of the billed amount', () => {
    const year = referenceLeistungsjahr(
      [
        { treatment_date: '2025-12-28', charged_amount: 100 },
        { treatment_date: '2026-01-04', charged_amount: 400 },
      ],
      '2026-01-31',
    );
    expect(year).toBe(2026);
  });

  it('prefers the earlier year on a tie', () => {
    const year = referenceLeistungsjahr(
      [
        { treatment_date: '2026-01-04', charged_amount: 100 },
        { treatment_date: '2025-12-28', charged_amount: 100 },
      ],
      '2026-01-31',
    );
    expect(year).toBe(2025);
  });

  it('falls back to the invoice date when no position is dated', () => {
    expect(
      referenceLeistungsjahr([{ treatment_date: '', charged_amount: 100 }], '2026-01-31'),
    ).toBe(2026);
    expect(referenceLeistungsjahr([], '2024-07-01')).toBe(2024);
  });
});

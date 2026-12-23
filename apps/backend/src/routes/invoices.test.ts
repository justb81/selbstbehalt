// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for /api/invoices (#12/#139/#142): atomic invoice+positions
// creation, detail-with-positions, the filter query, and the two independent
// lifecycle tracks (review / payment / submission) derived from the event log.

import type { BenefitCategory } from '@selbstbehalt/shared';
import { fullCover } from '@selbstbehalt/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { invoicePositions, submissions, tariffComponents } from '../db/schema.js';
import { seedComponent, seedInsured, useTestApp } from '../test/setup.js';

const ctx = useTestApp();
let insuredPersonId: string;

beforeEach(() => {
  ({ insuredPersonId } = seedInsured(ctx.db));
});

const baseInvoice = () => ({
  insured_person_id: insuredPersonId,
  invoice_date: '2026-06-01',
  provider_name: 'Dr. med. Müller',
  total_amount: 85.0,
});

async function createInvoice(body: unknown = baseInvoice()) {
  const res = await ctx.json('POST', '/api/invoices', body);
  return { res, body: await res.json() };
}

const clarify = (id: string, status: string, extra: object = {}) =>
  ctx.json('POST', `/api/invoices/${id}/clarification`, { status, ...extra });
const review = (id: string, status = 'geprüft', extra: object = {}) =>
  ctx.json('POST', `/api/invoices/${id}/review`, { status, ...extra });
const pay = (id: string, extra: object = {}) =>
  ctx.json('POST', `/api/invoices/${id}/payment`, { status: 'bezahlt', ...extra });
const getDetail = async (id: string) => (await ctx.app.request(`/api/invoices/${id}`)).json();

describe('self_paid_amount and the Selbstbehalt', () => {
  /** Runs one single-position invoice through to `erstattet`. */
  async function settle(
    charged: number,
    recognised: number,
    refundDate: string,
    benefit_category?: BenefitCategory,
  ) {
    const { body } = await createInvoice({
      ...baseInvoice(),
      total_amount: charged,
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 1,
          base_amount: charged,
          charged_amount: charged,
          benefit_category,
        },
      ],
    });
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'app' });
    const res = await ctx.json('PUT', `/api/invoices/${body.id}/refund`, {
      positions: [{ id: body.positions[0].id, refund_amount: recognised }],
      refund_date: refundDate,
    });
    return res.json();
  }
  const setSelbstbehalt = (selfRetention: number) =>
    ctx.db.update(tariffComponents).set({ self_retention: selfRetention }).run();

  it('counts an amount credited against the Selbstbehalt as self-borne', async () => {
    setSelbstbehalt(600);
    const invoice = await settle(60, 50, '2026-07-01');
    // The insurer recognised 50 € but transferred nothing.
    expect(invoice.positions[0].refund_amount).toBe(50);
    expect(invoice.self_paid_amount).toBe(60);
  });

  it('uses the Selbstbehalt up in the order the insurer settled the invoices', async () => {
    setSelbstbehalt(100);
    const settledLast = await settle(200, 200, '2026-09-01');
    expect(settledLast.self_paid_amount).toBe(100);

    const settledFirst = await settle(80, 80, '2026-07-01');
    expect(settledFirst.self_paid_amount).toBe(80);
    // Its 80 € now came first, so only 20 € are left to deduct from the later one.
    expect((await getDetail(settledLast.id)).self_paid_amount).toBe(20);

    const list = await (await ctx.app.request('/api/invoices')).json();
    expect(
      Object.fromEntries(
        list.map((i: { id: string; self_paid_amount: number }) => [i.id, i.self_paid_amount]),
      ),
    ).toEqual({ [settledLast.id]: 20, [settledFirst.id]: 80 });
  });

  it('uses up the Selbstbehalt of the component that covers the position', async () => {
    setSelbstbehalt(100);
    seedComponent(ctx.db, insuredPersonId, {
      kind: 'zahn',
      self_retention: 30,
      included_benefits: fullCover('zahnbehandlung'),
    });
    const dentist = await settle(80, 80, '2026-07-01', 'zahnbehandlung');
    expect(dentist.self_paid_amount).toBe(30);
    // Neither the treated area nor its absence draws on the dental component.
    expect((await settle(60, 60, '2026-08-01', 'ambulant')).self_paid_amount).toBe(60);
    expect((await settle(60, 60, '2026-09-01')).self_paid_amount).toBe(40);
  });

  it('follows a corrected Selbstbehalt and a reverted sibling refund', async () => {
    setSelbstbehalt(100);
    const first = await settle(80, 80, '2026-07-01');
    const second = await settle(200, 200, '2026-09-01');

    await ctx.json('POST', `/api/invoices/${first.id}/submission/revert`, {});
    expect((await getDetail(second.id)).self_paid_amount).toBe(100);

    setSelbstbehalt(0);
    expect((await getDetail(second.id)).self_paid_amount).toBe(0);
  });
});

describe('POST /api/invoices', () => {
  it('stores an invoice with its positions atomically and starts in the ground state', async () => {
    const { res, body } = await createInvoice({
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
        },
        {
          goae_number: '0340',
          treatment_date: '2026-06-01',
          multiplier: 3.5,
          base_amount: 20.11,
          charged_amount: 70.39,
          is_valid: false,
          flag_reason: 'Steigerungsfaktor überschreitet Regelgrenze',
        },
      ],
    });
    expect(res.status).toBe(201);
    expect(body.positions).toHaveLength(2);
    expect(body.positions[1].is_valid).toBe(false);
    expect(body.status).toEqual({
      review: 'neu',
      clarification: 'keine_rückfrage',
      payment: 'offen',
      submission: 'nicht_eingereicht',
      asked_on: null,
      paid_on: null,
    });
  });

  it('rejects a client-set status field (lifecycle is server-derived)', async () => {
    const res = await ctx.json('POST', '/api/invoices', { ...baseInvoice(), status: 'geprüft' });
    expect(res.status).toBe(400);
  });

  it('round-trips the Zahlungsziel and leaves it null when omitted', async () => {
    const withDue = await createInvoice({ ...baseInvoice(), payment_due_date: '2026-06-15' });
    expect(withDue.body.payment_due_date).toBe('2026-06-15');
    expect((await getDetail(withDue.body.id)).payment_due_date).toBe('2026-06-15');
    const [listed] = await (await ctx.app.request('/api/invoices')).json();
    expect(listed.payment_due_date).toBe('2026-06-15');

    const without = await createInvoice();
    expect(without.body.payment_due_date).toBeNull();
  });

  it('updates the Zahlungsziel on PUT', async () => {
    const { body } = await createInvoice({ ...baseInvoice(), payment_due_date: '2026-06-15' });
    const res = await ctx.json('PUT', `/api/invoices/${body.id}`, {
      payment_due_date: '2026-07-01',
    });
    expect(res.status).toBe(200);
    expect((await res.json()).payment_due_date).toBe('2026-07-01');
  });

  it('rejects an Arznei-/Hilfsmittel position whose Gesamtbetrag ≠ Anzahl × Basis with 400', async () => {
    const res = await ctx.json('POST', '/api/invoices', {
      ...baseInvoice(),
      positions: [
        {
          goae_number: '',
          goae_category: 'Arznei-/Hilfsmittel',
          treatment_date: '2026-06-01',
          quantity: 2,
          multiplier: 1,
          base_amount: 24.95,
          charged_amount: 40.0, // should be 49.90
        },
      ],
    });
    expect(res.status).toBe(400);
    expect(ctx.db.select().from(invoicePositions).all()).toHaveLength(0);
  });

  it('records a Sanitätshaus invoice whose positions are all non-reimbursable', async () => {
    // A pure Hilfsmittel-Rechnung under a tariff that does not cover Hilfsmittel: the
    // client computes eligible_amount = 0 per position, and the roll-up must keep it at
    // 0 rather than NULL — 0 means "nothing reimbursable", NULL means "unknown", and
    // only the former lets the UI say so and keeps the amount out of R_Y.
    const { res, body } = await createInvoice({
      ...baseInvoice(),
      provider_name: 'Sanitätshaus Meier',
      provider_type: 'sanitaetshaus',
      total_amount: 300,
      positions: [
        {
          goae_number: '',
          goae_category: 'Arznei-/Hilfsmittel',
          benefit_category: 'hilfsmittel',
          description: 'Einlagen',
          treatment_date: '2026-06-01',
          quantity: 2,
          multiplier: 1,
          base_amount: 150,
          charged_amount: 300,
          eligible_amount: 0,
        },
      ],
    });
    expect(res.status).toBe(201);
    expect(body.provider_type).toBe('sanitaetshaus');
    expect(body.positions[0].benefit_category).toBe('hilfsmittel');
    expect(body.eligible_amount).toBe(0);
    // The cost is still fully recorded as self-borne.
    expect(body.self_paid_amount).toBe(300);
  });

  it('rolls back the invoice when a position is invalid (atomicity)', async () => {
    const res = await ctx.json('POST', '/api/invoices', {
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 0,
          base_amount: 1,
          charged_amount: 1,
        },
      ],
    });
    expect(res.status).toBe(400);
    expect(ctx.db.select().from(invoicePositions).all()).toHaveLength(0);
  });

  it('rejects an invoice for an unknown insured person with 400', async () => {
    const res = await ctx.json('POST', '/api/invoices', {
      ...baseInvoice(),
      insured_person_id: crypto.randomUUID(),
    });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/invoices', () => {
  it('filters by insured person, track status, period and search term', async () => {
    await createInvoice({
      ...baseInvoice(),
      invoice_date: '2026-01-15',
      provider_name: 'Zahn Dr. A',
    });
    await createInvoice({ ...baseInvoice(), invoice_date: '2026-08-20', provider_name: 'Dr. B' });

    const byPeriod = await (
      await ctx.app.request('/api/invoices?from=2026-06-01&to=2026-12-31')
    ).json();
    expect(byPeriod).toHaveLength(1);
    expect(byPeriod[0].provider_name).toBe('Dr. B');

    const bySearch = await (await ctx.app.request('/api/invoices?q=Zahn')).json();
    expect(bySearch).toHaveLength(1);

    const byInsured = await (
      await ctx.app.request(`/api/invoices?insured_person_id=${insuredPersonId}`)
    ).json();
    expect(byInsured).toHaveLength(2);

    const bySubmission = await (await ctx.app.request('/api/invoices?submission=erstattet')).json();
    expect(bySubmission).toHaveLength(0);
    const byPayment = await (await ctx.app.request('/api/invoices?payment=offen')).json();
    expect(byPayment).toHaveLength(2);
  });

  it('filters by an independent track once it has moved', async () => {
    const { body: a } = await createInvoice({ ...baseInvoice(), provider_name: 'Paid Dr.' });
    await createInvoice({ ...baseInvoice(), provider_name: 'Open Dr.' });
    await review(a.id);
    await pay(a.id);

    const paid = await (await ctx.app.request('/api/invoices?payment=bezahlt')).json();
    expect(paid).toHaveLength(1);
    expect(paid[0].provider_name).toBe('Paid Dr.');
    expect(paid[0].status.payment).toBe('bezahlt');
  });

  it('omits positions by default and returns them with ?include=positions (#463)', async () => {
    const position = (goae: string, amount: number) => ({
      goae_number: goae,
      treatment_date: '2026-06-01',
      multiplier: 2.3,
      base_amount: amount / 2,
      charged_amount: amount,
    });
    await createInvoice({
      ...baseInvoice(),
      provider_name: 'Dr. Zwei',
      positions: [position('0001', 10.72), position('0003', 20.4)],
    });
    await createInvoice({ ...baseInvoice(), provider_name: 'Dr. Null' });

    const plain = await (await ctx.app.request('/api/invoices')).json();
    expect(plain).toHaveLength(2);
    expect(plain.every((inv: { positions?: unknown }) => inv.positions === undefined)).toBe(true);

    const withPositions = await (await ctx.app.request('/api/invoices?include=positions')).json();
    expect(withPositions).toHaveLength(2);
    const byProvider = Object.fromEntries(
      withPositions.map((inv: { provider_name: string; positions: unknown[] }) => [
        inv.provider_name,
        inv.positions,
      ]),
    );
    // Each invoice keeps its own lines — the single grouped query must not mix them.
    expect(
      (byProvider['Dr. Zwei'] as { goae_number: string }[]).map((p) => p.goae_number).sort(),
    ).toEqual(['0001', '0003']);
    expect(byProvider['Dr. Null']).toEqual([]);
  });

  it('combines ?include=positions with the filters', async () => {
    await createInvoice({ ...baseInvoice(), provider_name: 'Dr. Treffer' });
    await createInvoice({ ...baseInvoice(), provider_name: 'Dr. Daneben' });

    const filtered = await (
      await ctx.app.request('/api/invoices?q=Treffer&include=positions')
    ).json();
    expect(filtered).toHaveLength(1);
    expect(filtered[0]).toMatchObject({ provider_name: 'Dr. Treffer', positions: [] });
  });

  it('rejects an unknown include value with 400', async () => {
    const res = await ctx.app.request('/api/invoices?include=alles');
    expect(res.status).toBe(400);
  });

  it('treats LIKE wildcards in the search term literally', async () => {
    await createInvoice({ ...baseInvoice(), provider_name: 'Dr. 50% Rabatt' });
    await createInvoice({ ...baseInvoice(), provider_name: 'Dr. ohne Sonderzeichen' });

    const wildcard = await (
      await ctx.app.request(`/api/invoices?q=${encodeURIComponent('%')}`)
    ).json();
    expect(wildcard).toHaveLength(1);
    expect(wildcard[0].provider_name).toBe('Dr. 50% Rabatt');
  });
});

describe('GET /api/invoices/:id', () => {
  it('returns the invoice with its positions', async () => {
    const { body } = await createInvoice({
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
        },
      ],
    });
    const res = await ctx.app.request(`/api/invoices/${body.id}`);
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail.positions).toHaveLength(1);
    expect(detail.positions[0].goae_number).toBe('0001');
  });

  it('returns 404 for an unknown invoice', async () => {
    const res = await ctx.app.request(`/api/invoices/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});

describe('PUT /api/invoices/:id', () => {
  it('updates invoice metadata while it is unpaid and unsubmitted', async () => {
    const { body } = await createInvoice({
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
        },
      ],
    });
    await review(body.id); // geprüft alone does not lock editing
    const res = await ctx.json('PUT', `/api/invoices/${body.id}`, { notes: 'ok' });
    const updated = await res.json();
    expect(res.status).toBe(200);
    expect(updated.notes).toBe('ok');
    expect(updated.positions).toHaveLength(1);
  });

  it('locks editing once the invoice is paid (422)', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await pay(body.id);
    const res = await ctx.json('PUT', `/api/invoices/${body.id}`, { total_amount: 1 });
    expect(res.status).toBe(422);
  });

  it('locks editing once the invoice is submitted (422)', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    const res = await ctx.json('PUT', `/api/invoices/${body.id}`, { notes: 'ok', positions: [] });
    expect(res.status).toBe(422);
  });

  it('takes the transfer data of a submitted invoice, which still has to be paid', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    const transfer = (iban: string) =>
      ctx.json('PUT', `/api/invoices/${body.id}`, {
        iban,
        payee_name: 'Muster-Abrechnung GmbH',
        payment_reference: 'KP-7104',
      });

    const res = await transfer('DE89 3704 0044 0532 0130 00');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      iban: 'DE89370400440532013000',
      payee_name: 'Muster-Abrechnung GmbH',
      payment_reference: 'KP-7104',
    });

    expect((await transfer('DE89 3704 0044 0532 0130 01')).status).toBe(400);
  });

  it('still changes the name and the notes of a paid and submitted invoice', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await pay(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    const res = await ctx.json('PUT', `/api/invoices/${body.id}`, {
      provider_name: 'Klinik am Park',
      notes: 'Name war falsch gelesen',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      provider_name: 'Klinik am Park',
      notes: 'Name war falsch gelesen',
      total_amount: body.total_amount,
      status: { payment: 'bezahlt', submission: 'eingereicht' },
    });
  });
});

describe('DELETE /api/invoices/:id', () => {
  it('deletes an invoice (204) and cascades to positions', async () => {
    const { body } = await createInvoice({
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
        },
      ],
    });
    const res = await ctx.json('DELETE', `/api/invoices/${body.id}`);
    expect(res.status).toBe(204);
    expect(ctx.db.select().from(invoicePositions).all()).toHaveLength(0);
  });
});

describe('POST /api/invoices/:id/review', () => {
  it('toggles neu → geprüft', async () => {
    const { body } = await createInvoice();
    const res = await review(body.id);
    expect(res.status).toBe(200);
    expect((await res.json()).status.review).toBe('geprüft');
  });

  it('allows geprüft → neu while payment and submission are untouched', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    const res = await review(body.id, 'neu');
    expect(res.status).toBe(200);
    expect((await res.json()).status.review).toBe('neu');
  });

  it('rejects geprüft → neu once the invoice is paid (409)', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await pay(body.id);
    const res = await review(body.id, 'neu');
    expect(res.status).toBe(409);
  });

  it('rejects setting the review status it already has (409)', async () => {
    const { body } = await createInvoice();
    const res = await review(body.id, 'neu');
    expect(res.status).toBe(409);
  });
});

describe('POST /api/invoices/:id/clarification', () => {
  it('records the question to the practice with the asking day', async () => {
    const { body } = await createInvoice();
    const res = await clarify(body.id, 'in_klärung');
    expect(res.status).toBe(200);
    const { status } = await res.json();
    expect(status.clarification).toBe('in_klärung');
    expect(status.asked_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it.each(['geklärt', 'strittig'])('closes an open question as %s', async (answer) => {
    const { body } = await createInvoice();
    await clarify(body.id, 'in_klärung');
    const res = await clarify(body.id, answer, { note: 'Antwort der Praxis' });
    expect(res.status).toBe(200);
    const { status } = await res.json();
    expect(status.clarification).toBe(answer);
    expect(status.asked_on).toBeNull();
  });

  it('rejects an answer without an open question (409)', async () => {
    const { body } = await createInvoice();
    expect((await clarify(body.id, 'geklärt')).status).toBe(409);
  });

  it('rejects the status it already has (409) and an unknown one (400)', async () => {
    const { body } = await createInvoice();
    expect((await clarify(body.id, 'keine_rückfrage')).status).toBe(409);
    expect((await clarify(body.id, 'offen')).status).toBe(400);
  });

  it('returns 404 for an unknown invoice', async () => {
    const res = await clarify('00000000-0000-4000-8000-000000000000', 'in_klärung');
    expect(res.status).toBe(404);
  });

  it('can be taken back and asked again after an answer', async () => {
    const { body } = await createInvoice();
    await clarify(body.id, 'in_klärung');
    const reverted = await (await clarify(body.id, 'keine_rückfrage')).json();
    expect(reverted.status.asked_on).toBeNull();

    await clarify(body.id, 'in_klärung');
    await clarify(body.id, 'strittig');
    expect((await clarify(body.id, 'in_klärung')).status).toBe(200);
  });

  it('locks neither payment, submission nor editing', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await clarify(body.id, 'in_klärung');
    const edit = await ctx.json('PUT', `/api/invoices/${body.id}`, { provider_name: 'Dr. Neu' });
    expect(edit.status).toBe(200);
    expect((await pay(body.id)).status).toBe(200);
    const { status } = await (await ctx.app.request(`/api/invoices/${body.id}`)).json();
    expect(status).toMatchObject({ clarification: 'in_klärung', payment: 'bezahlt' });
  });

  it('is filterable and part of the list (view and event log agree)', async () => {
    const { body: asked } = await createInvoice();
    await createInvoice();
    await clarify(asked.id, 'in_klärung');

    const list = await (
      await ctx.app.request(`/api/invoices?clarification=${encodeURIComponent('in_klärung')}`)
    ).json();
    expect(list).toHaveLength(1);
    const detail = await (await ctx.app.request(`/api/invoices/${asked.id}`)).json();
    expect(list[0].status).toEqual(detail.status);
  });
});

describe('GET /api/invoices/:id/events', () => {
  it('lists events in recording order, regardless of a back- or future-dated payment', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await pay(body.id, { paid_on: '2099-01-01' });
    await clarify(body.id, 'in_klärung');

    const events = await (await ctx.app.request(`/api/invoices/${body.id}/events`)).json();
    expect(events.map((e: { status: string }) => e.status)).toEqual([
      'in_klärung',
      'bezahlt',
      'geprüft',
      'neu',
    ]);
  });
});

describe('POST /api/invoices/:id/payment', () => {
  it('marks a reviewed invoice as bezahlt and records the payment date', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    const res = await pay(body.id, { paid_on: '2026-07-15' });
    expect(res.status).toBe(200);
    const updated = await res.json();
    expect(updated.status.payment).toBe('bezahlt');
    expect(updated.status.paid_on).toBe('2026-07-15');
  });

  it('defaults the payment date to today when omitted', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    const updated = await (await pay(body.id)).json();
    expect(updated.status.paid_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('rejects paying an unreviewed invoice (409)', async () => {
    const { body } = await createInvoice();
    const res = await pay(body.id);
    expect(res.status).toBe(409);
  });

  it('reverts bezahlt → offen and clears the payment date', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await pay(body.id, { paid_on: '2026-07-15' });
    const res = await ctx.json('POST', `/api/invoices/${body.id}/payment`, { status: 'offen' });
    expect(res.status).toBe(200);
    const updated = await res.json();
    expect(updated.status.payment).toBe('offen');
    expect(updated.status.paid_on).toBeNull();
  });
});

describe('append order of the status log', () => {
  it('lets a later revert win over a future-dated Zahlungsdatum', async () => {
    // The view orders by rowid, not changed_at (ADR-0008).
    const { body } = await createInvoice(baseInvoice());
    await ctx.json('POST', `/api/invoices/${body.id}/review`, { status: 'geprüft' });
    await ctx.json('POST', `/api/invoices/${body.id}/payment`, {
      status: 'bezahlt',
      paid_on: '2099-12-31',
    });
    const res = await ctx.json('POST', `/api/invoices/${body.id}/payment`, { status: 'offen' });
    expect((await res.json()).status).toMatchObject({ payment: 'offen', paid_on: null });
  });
});

describe('POST /api/invoices/:id/submit', () => {
  it('submits a reviewed invoice without requiring payment first (parallel tracks)', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    const res = await ctx.json('POST', `/api/invoices/${body.id}/submit`, {
      submitted_via: 'email',
      expected_refund: 62.5,
    });
    expect(res.status).toBe(201);
    const submission = await res.json();
    expect(submission.invoice_id).toBe(body.id);
    expect(submission.submitted_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const detail = await getDetail(body.id);
    expect(detail.status.submission).toBe('eingereicht');
    // Payment is still open — reimbursement can precede paying the doctor.
    expect(detail.status.payment).toBe('offen');
  });

  it('rejects submitting an unreviewed invoice with 409', async () => {
    const { body } = await createInvoice();
    const res = await ctx.json('POST', `/api/invoices/${body.id}/submit`, {
      submitted_via: 'email',
    });
    expect(res.status).toBe(409);
  });

  it('rejects submitting an already-submitted invoice with 409', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    const res = await ctx.json('POST', `/api/invoices/${body.id}/submit`, {
      submitted_via: 'post',
    });
    expect(res.status).toBe(409);
  });

  it('returns 404 when submitting an unknown invoice', async () => {
    const res = await ctx.json('POST', `/api/invoices/${crypto.randomUUID()}/submit`, {});
    expect(res.status).toBe(404);
  });

  // Regression for #407: guard and write run without an `await` between them
  // (the body is parsed by the validator middleware *before* the handler), so
  // two simultaneous submits — a double click, two tabs — are serialised and
  // cannot both pass the `nicht_eingereicht` check.
  it('serialises two simultaneous submits: one 201, one 409, one submission', async () => {
    const { body } = await createInvoice();
    await review(body.id);

    const [first, second] = await Promise.all([
      ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' }),
      ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'post' }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);

    const rows = ctx.db.select().from(submissions).where(eq(submissions.invoice_id, body.id)).all();
    expect(rows).toHaveLength(1);

    const events = await (await ctx.app.request(`/api/invoices/${body.id}/events`)).json();
    expect(
      events.filter((e: { track: string; status: string }) => e.status === 'eingereicht'),
    ).toHaveLength(1);
  });
});

describe('PUT /api/invoices/:id/refund', () => {
  async function submittedWithPosition() {
    const { body } = await createInvoice({
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
        },
      ],
    });
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    return { invoice_id: body.id as string, positionId: body.positions[0].id as string };
  }

  it('records a refund and moves the submission track to erstattet', async () => {
    const { invoice_id: invoiceId, positionId } = await submittedWithPosition();
    const res = await ctx.json('PUT', `/api/invoices/${invoiceId}/refund`, {
      positions: [{ id: positionId, refund_amount: 62.5 }],
      refund_date: '2026-07-01',
    });
    expect(res.status).toBe(200);
    const detail = await getDetail(invoiceId);
    expect(detail.status.submission).toBe('erstattet');
    expect(detail.positions[0].refund_amount).toBe(62.5);
  });

  it('records a zero refund (Ablehnung) and moves the submission track to erstattet', async () => {
    const { invoice_id: invoiceId, positionId } = await submittedWithPosition();
    await ctx.json('PUT', `/api/invoices/${invoiceId}/refund`, {
      positions: [{ id: positionId, refund_amount: 0 }],
      note: 'Leistung nicht im Tarif',
    });
    const detail = await getDetail(invoiceId);
    expect(detail.status.submission).toBe('erstattet');
  });

  it('rejects refunding an invoice that was never submitted with 409', async () => {
    const { body } = await createInvoice();
    const res = await ctx.json('PUT', `/api/invoices/${body.id}/refund`, { positions: [] });
    expect(res.status).toBe(409);
  });

  it('corrects an already-recorded refund in place without a new status event', async () => {
    const { invoice_id: invoiceId, positionId } = await submittedWithPosition();
    await ctx.json('PUT', `/api/invoices/${invoiceId}/refund`, {
      positions: [{ id: positionId, refund_amount: 62.5 }],
      refund_date: '2026-07-01',
    });

    const res = await ctx.json('PUT', `/api/invoices/${invoiceId}/refund`, {
      positions: [{ id: positionId, refund_amount: 55 }],
      refund_date: '2026-07-05',
    });
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail.status.submission).toBe('erstattet');
    expect(detail.positions[0].refund_amount).toBe(55);

    const events = await (await ctx.app.request(`/api/invoices/${invoiceId}/events`)).json();
    expect(events.filter((e: { status: string }) => e.status === 'erstattet')).toHaveLength(1);
  });
});

describe('GET/PUT /api/invoices/:id/submission', () => {
  async function submittedInvoice() {
    const { body } = await createInvoice();
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, {
      submitted_via: 'email',
      expected_refund: 62.5,
    });
    return body.id as string;
  }

  it('returns the current submission', async () => {
    const invoiceId = await submittedInvoice();
    const res = await ctx.app.request(`/api/invoices/${invoiceId}/submission`);
    expect(res.status).toBe(200);
    const submission = await res.json();
    expect(submission.submitted_via).toBe('email');
    expect(submission.expected_refund).toBe(62.5);
  });

  it('returns 404 when the invoice was never submitted', async () => {
    const { body } = await createInvoice();
    const res = await ctx.app.request(`/api/invoices/${body.id}/submission`);
    expect(res.status).toBe(404);
  });

  it('corrects the submission in place while staying eingereicht', async () => {
    const invoiceId = await submittedInvoice();
    const res = await ctx.json('PUT', `/api/invoices/${invoiceId}/submission`, {
      submitted_via: 'post',
      expected_refund: 70,
    });
    expect(res.status).toBe(200);
    const updated = await res.json();
    expect(updated.submitted_via).toBe('post');
    expect(updated.expected_refund).toBe(70);

    const detail = await getDetail(invoiceId);
    expect(detail.status.submission).toBe('eingereicht');
  });

  it('rejects editing the submission of a non-eingereicht invoice with 409', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    const res = await ctx.json('PUT', `/api/invoices/${body.id}/submission`, {
      submitted_via: 'post',
    });
    expect(res.status).toBe(409);
  });
});

describe('POST /api/invoices/:id/submission/revert', () => {
  it('reverts eingereicht back to nicht_eingereicht and deletes the submission', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });

    const res = await ctx.json('POST', `/api/invoices/${body.id}/submission/revert`, {});
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail.status.submission).toBe('nicht_eingereicht');

    const submissionRes = await ctx.app.request(`/api/invoices/${body.id}/submission`);
    expect(submissionRes.status).toBe(404);

    // It can be submitted again.
    const resubmit = await ctx.json('POST', `/api/invoices/${body.id}/submit`, {
      submitted_via: 'post',
    });
    expect(resubmit.status).toBe(201);
  });

  it('reverts erstattet back to eingereicht and clears the refund amounts', async () => {
    const { body } = await createInvoice({
      ...baseInvoice(),
      positions: [
        {
          goae_number: '0001',
          treatment_date: '2026-06-01',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
        },
      ],
    });
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    await ctx.json('PUT', `/api/invoices/${body.id}/refund`, {
      positions: [{ id: body.positions[0].id, refund_amount: 10.72 }],
      refund_date: '2026-07-01',
    });

    const res = await ctx.json('POST', `/api/invoices/${body.id}/submission/revert`, {});
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail.status.submission).toBe('eingereicht');
    expect(detail.positions[0].refund_amount).toBeNull();
    expect(detail.self_paid_amount).toBe(10.72);

    const submission = await (await ctx.app.request(`/api/invoices/${body.id}/submission`)).json();
    expect(submission.refund_date).toBeNull();
  });

  it('logs the revert as a submission status event', async () => {
    const { body } = await createInvoice();
    await review(body.id);
    await ctx.json('POST', `/api/invoices/${body.id}/submit`, { submitted_via: 'email' });
    await ctx.json('POST', `/api/invoices/${body.id}/submission/revert`, {
      note: 'Falsch eingereicht',
    });

    const events = await (await ctx.app.request(`/api/invoices/${body.id}/events`)).json();
    expect(events[0].track).toBe('submission');
    expect(events[0].status).toBe('nicht_eingereicht');
    expect(events[0].note).toBe('Falsch eingereicht');
  });

  it('rejects reverting a never-submitted invoice with 409', async () => {
    const { body } = await createInvoice();
    const res = await ctx.json('POST', `/api/invoices/${body.id}/submission/revert`, {});
    expect(res.status).toBe(409);
  });

  it('returns 404 when reverting an unknown invoice', async () => {
    const res = await ctx.json(
      'POST',
      `/api/invoices/${crypto.randomUUID()}/submission/revert`,
      {},
    );
    expect(res.status).toBe(404);
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { invoice as baseInvoice } from '@selbstbehalt/shared/testing';
import type { InvoiceStatus, InvoiceWithPositions } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from './errors';

const { get, getSubmission, listWithPositions, insured, person } = vi.hoisted(() => ({
  get: vi.fn(),
  getSubmission: vi.fn(),
  listWithPositions: vi.fn(),
  insured: vi.fn(),
  person: vi.fn(),
}));

vi.mock('./index.js', () => ({
  api: {
    invoices: { get, getSubmission, listWithPositions },
    insured: { get: insured },
    persons: { get: person },
  },
}));

import { loadInvoiceContext } from './invoice-context';

const invoice = (
  submission: InvoiceStatus['submission'] = 'eingereicht',
): InvoiceWithPositions => ({
  ...baseInvoice({ status: { review: 'geprüft', submission } }),
  positions: [],
});
const INSURED = { id: 'ip-1', person_id: 'p-1' };
const SUBMISSION = { id: 'sub-1', invoice_id: 'inv-1', refund_date: '2026-04-01' };

beforeEach(() => {
  get.mockReset().mockResolvedValue(invoice());
  getSubmission.mockReset().mockResolvedValue(SUBMISSION);
  listWithPositions.mockReset().mockResolvedValue([invoice()]);
  insured.mockReset().mockResolvedValue(INSURED);
  person.mockReset().mockResolvedValue({ id: 'p-1', birth_date: '1985-04-01' });
});

describe('loadInvoiceContext', () => {
  it('gathers everything around the invoice', async () => {
    expect(await loadInvoiceContext('inv-1')).toEqual({
      invoice: invoice(),
      insuredPerson: INSURED,
      birthDate: '1985-04-01',
      history: [invoice()],
      submission: SUBMISSION,
      incomplete: false,
    });
    expect(listWithPositions).toHaveBeenCalledWith({ insured_person_id: 'ip-1' });
  });

  it('does not ask for a submission that cannot exist', async () => {
    get.mockResolvedValue(invoice('nicht_eingereicht'));
    expect(await loadInvoiceContext('inv-1')).toMatchObject({
      submission: null,
      incomplete: false,
    });
    expect(getSubmission).not.toHaveBeenCalled();
  });

  it('fails when the invoice itself is missing', async () => {
    get.mockRejectedValue(new ApiError('Rechnung nicht gefunden', 404));
    await expect(loadInvoiceContext('inv-1')).rejects.toThrow('Rechnung nicht gefunden');
  });

  it('marks what could not be loaded as unknown instead of empty', async () => {
    insured.mockRejectedValue(new Error('offline'));
    listWithPositions.mockRejectedValue(new Error('offline'));
    getSubmission.mockRejectedValue(new Error('offline'));
    expect(await loadInvoiceContext('inv-1')).toMatchObject({
      insuredPerson: null,
      history: null,
      submission: undefined,
      incomplete: true,
    });
  });

  it('keeps the insured person when only the birth date is missing', async () => {
    person.mockRejectedValue(new Error('offline'));
    expect(await loadInvoiceContext('inv-1')).toMatchObject({
      insuredPerson: INSURED,
      birthDate: null,
      incomplete: true,
    });
  });

  it('takes a 404 as "no submission recorded"', async () => {
    getSubmission.mockRejectedValue(new ApiError('Keine Einreichung', 404));
    expect(await loadInvoiceContext('inv-1')).toMatchObject({
      submission: null,
      incomplete: false,
    });
  });
});

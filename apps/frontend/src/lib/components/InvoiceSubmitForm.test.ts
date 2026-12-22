// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { invoice } from '@selbstbehalt/shared/testing';
import { toIsoDate, todayIso } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api/index.js', () => ({
  api: { invoices: { submit: vi.fn(), updateSubmission: vi.fn() } },
}));
vi.mock('svelte-sonner', () => ({ toast: vi.fn() }));

import { toast } from 'svelte-sonner';
import { api } from '#lib/api/index.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import type { QueuedWrite } from '#lib/offline/queue.js';
import InvoiceSubmitForm from './InvoiceSubmitForm.svelte';

const submit = vi.mocked(api.invoices.submit);
const updateSubmission = vi.mocked(api.invoices.updateSubmission);

const INVOICE = { ...invoice({ eligible_amount: 88.2 }), positions: [] };

function setup(props: Partial<Parameters<typeof render<typeof InvoiceSubmitForm>>[1]> = {}) {
  const onSaved = vi.fn();
  render(InvoiceSubmitForm, {
    props: { invoice: INVOICE, invoiceHref: '/invoices/inv-1', onSaved, ...props },
  });
  return { user: userEvent.setup(), onSaved };
}

/** The local day of a stored instant. */
const dayOf = (iso: string | null | undefined) => toIsoDate(new Date(iso!));

beforeEach(() => {
  submit.mockReset().mockResolvedValue({} as never);
  updateSubmission.mockReset().mockResolvedValue({} as never);
});

describe('InvoiceSubmitForm', () => {
  it('records way and day, and what the tariff promises', async () => {
    const { user, onSaved } = setup({ insurerName: 'Musterkranken AG' } as never);
    expect(
      screen.getByRole('heading', { name: 'Beleg an Musterkranken AG schicken' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'App' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Post' }));
    await user.click(screen.getByRole('button', { name: 'Ist eingereicht' }));

    const [id, input] = submit.mock.calls[0]!;
    expect(id).toBe('inv-1');
    expect(input).toMatchObject({ submitted_via: 'post', expected_refund: 88.2 });
    expect(dayOf(input.submitted_at)).toBe(todayIso());
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('leads back without saving when the invoice is kept', () => {
    setup({ keep: true } as never);
    expect(screen.getByRole('link', { name: 'Behalten' })).toHaveAttribute(
      'href',
      '/invoices/inv-1',
    );
    expect(screen.getByRole('heading', { name: 'Beleg an die Kasse schicken' })).toBeVisible();
  });

  it('corrects a recorded submission and leaves the estimate alone', async () => {
    const { user } = setup({
      submission: {
        id: 'sub-1',
        invoice_id: 'inv-1',
        submitted_at: '2026-04-02T10:00:00.000Z',
        submitted_via: 'email',
        expected_refund: 50,
      },
    } as never);
    const day = screen.getByLabelText('Eingereicht am');
    expect(day).toHaveValue('2026-04-02');
    await user.clear(day);
    await user.type(day, '2026-04-05');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    const [, input] = updateSubmission.mock.calls[0]!;
    expect(input).toEqual({ submitted_at: expect.any(String), submitted_via: 'email' });
    expect(dayOf(input.submitted_at)).toBe('2026-04-05');
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps the form when saving fails', async () => {
    submit.mockRejectedValue(new Error('Serverfehler'));
    const { user, onSaved } = setup();
    await user.click(screen.getByRole('button', { name: 'Ist eingereicht' }));
    expect(await screen.findByText('Serverfehler')).toBeVisible();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('moves on when the entry waits for the connection', async () => {
    submit.mockRejectedValue(new OfflineQueuedError({} as QueuedWrite));
    const { user, onSaved } = setup();
    await user.click(screen.getByRole('button', { name: 'Ist eingereicht' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/^Offline/));
  });
});

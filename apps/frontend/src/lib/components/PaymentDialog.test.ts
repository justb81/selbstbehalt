// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { todayIso, type Invoice } from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api/index.js', () => ({ api: { invoices: { changePayment: vi.fn() } } }));

import { api } from '#lib/api/index.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import type { QueuedWrite } from '#lib/offline/queue.js';
import PaymentDialog from './PaymentDialog.svelte';

const INVOICE = {
  id: 'inv-1',
  provider_name: 'Zahnarztpraxis am Markt',
  total_amount: 185.94,
} as Invoice;
const PAID = { ...INVOICE, status: { payment: 'bezahlt' } } as Invoice;

const changePayment = vi.mocked(api.invoices.changePayment);

function setup(offerSubmission = false) {
  const callbacks = { onSaved: vi.fn(), onQueued: vi.fn(), onClose: vi.fn() };
  render(PaymentDialog, { props: { invoice: INVOICE, offerSubmission, ...callbacks } });
  return callbacks;
}

describe('PaymentDialog', () => {
  beforeEach(() => {
    changePayment.mockReset().mockResolvedValue(PAID);
  });

  it('names the invoice and saves today unless told otherwise', async () => {
    const { onSaved, onClose } = setup();
    expect(screen.getByRole('dialog', { name: 'Wann bezahlt?' })).toHaveAccessibleDescription(
      /Zahnarztpraxis am Markt, 185,94\s€/,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(changePayment).toHaveBeenCalledWith('inv-1', {
      status: 'bezahlt',
      paid_on: todayIso(),
    });
    expect(onSaved).toHaveBeenCalledWith(PAID, false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('takes a later day for a Terminüberweisung', async () => {
    const user = userEvent.setup();
    setup();
    const date = screen.getByLabelText('Zahlungsdatum');
    await user.clear(date);
    await user.type(date, '2099-12-24');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(changePayment).toHaveBeenCalledWith('inv-1', {
      status: 'bezahlt',
      paid_on: '2099-12-24',
    });
  });

  it('leads on to submitting only where that is offered, and lets the user stay', async () => {
    const { onSaved } = setup(true);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern, weiter zum Einreichen' }));
    expect(onSaved).toHaveBeenLastCalledWith(PAID, true);

    await userEvent.click(screen.getByRole('button', { name: 'Nur speichern' }));
    expect(onSaved).toHaveBeenLastCalledWith(PAID, false);
  });

  it('stays open with the reason when saving fails', async () => {
    changePayment.mockRejectedValue(new Error('Server nicht erreichbar'));
    const { onSaved, onClose } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Server nicht erreichbar');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes when the change is stored for later, so it is not queued twice', async () => {
    changePayment.mockRejectedValue(new OfflineQueuedError({} as QueuedWrite));
    const { onSaved, onQueued, onClose } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onQueued).toHaveBeenCalledWith(expect.stringMatching(/^Offline/)));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('closes on Escape without saving', async () => {
    const { onClose } = setup();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(changePayment).not.toHaveBeenCalled();
  });
});

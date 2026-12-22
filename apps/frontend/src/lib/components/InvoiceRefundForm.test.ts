// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { breLadder, invoice, position } from '@selbstbehalt/shared/testing';
import {
  todayIso,
  type InsuredPerson,
  type InvoicePosition,
  type InvoiceStatus,
} from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api/index.js', () => ({ api: { invoices: { refund: vi.fn() } } }));
vi.mock('svelte-sonner', () => ({ toast: vi.fn() }));

import { toast } from 'svelte-sonner';
import { api } from '#lib/api/index.js';
import type { InvoiceContext } from '#lib/api/invoice-context.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import type { QueuedWrite } from '#lib/offline/queue.js';
import InvoiceRefundForm from './InvoiceRefundForm.svelte';

const refund = vi.mocked(api.invoices.refund);

const line = (id: string, amount: number, over: Partial<InvoicePosition> = {}) =>
  position({ id, charged_amount: amount, eligible_amount: amount, refund_amount: null, ...over });

function setup(
  positions: InvoicePosition[],
  {
    submission = 'eingereicht',
    ...over
  }: Partial<Omit<InvoiceContext, 'submission'>> & {
    submission?: InvoiceStatus['submission'];
    recorded?: InvoiceContext['submission'];
  } = {},
) {
  const { recorded = null, ...rest } = over;
  const context: InvoiceContext = {
    invoice: { ...invoice({ status: { review: 'geprüft', submission } }), positions },
    insuredPerson: {
      self_retention: 600,
      bre_structure: breLadder('2025-01-01'),
    } as InsuredPerson,
    birthDate: null,
    history: [],
    incomplete: false,
    ...rest,
    submission: 'recorded' in over ? over.recorded : recorded,
  };
  const onSaved = vi.fn();
  render(InvoiceRefundForm, { props: { context, invoiceHref: '/invoices/inv-1', onSaved } });
  return { user: userEvent.setup(), onSaved };
}

const total = () => screen.getByLabelText<HTMLInputElement>('Von der Kasse anerkannt (€)');
const row = (label: string) => screen.getByText(label).parentElement;
const save = () => screen.getByRole('button', { name: 'Speichern' });

beforeEach(() => {
  refund.mockReset().mockResolvedValue({} as never);
  vi.mocked(toast).mockClear();
});

describe('InvoiceRefundForm', () => {
  it('saves the expected amount with one click', async () => {
    const { user, onSaved } = setup([line('a', 30), line('b', 10)]);
    expect(total().value).toBe('40');
    await user.click(save());

    expect(refund).toHaveBeenCalledWith('inv-1', {
      positions: [
        { id: 'a', refund_amount: 30 },
        { id: 'b', refund_amount: 10 },
      ],
      refund_date: todayIso(),
      note: null,
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('spreads another amount over the positions and names the difference', async () => {
    const { user } = setup([line('a', 30), line('b', 10)]);
    await user.clear(total());
    await user.type(total(), '20');
    expect(screen.getByText(/20,00\s€ weniger als erwartet/)).toBeVisible();
    await user.type(screen.getByLabelText('Notiz (optional)'), 'Material gekürzt');
    await user.click(save());

    expect(refund).toHaveBeenCalledWith(
      'inv-1',
      expect.objectContaining({
        positions: [
          { id: 'a', refund_amount: 15 },
          { id: 'b', refund_amount: 5 },
        ],
        note: 'Material gekürzt',
      }),
    );
  });

  it.each([
    ['35', 25, /10,00\s€ mehr als erwartet/],
    ['45', 25, /mehr als der Rechnungsbetrag/],
  ])('comments on %s €', async (amount, eligible, text) => {
    const { user } = setup([line('a', 40, { eligible_amount: eligible })]);
    await user.clear(total());
    await user.type(total(), amount);
    expect(screen.getByText(text)).toBeVisible();
  });

  it('expects nothing in particular where the tariff is unknown', () => {
    setup([line('a', 40, { eligible_amount: null })]);
    expect(total().value).toBe('40');
    expect(screen.queryByText(/erwartet/)).not.toBeInTheDocument();
  });

  it('does not take an empty field for a rejection', async () => {
    const { user } = setup([line('a', 40)]);
    await user.clear(total());
    expect(screen.queryByText('Kommt aufs Konto')).not.toBeInTheDocument();
    await user.click(save());
    expect(refund).not.toHaveBeenCalled();
  });

  it('records a rejection as 0', async () => {
    const { user } = setup([line('a', 30), line('b', 10)]);
    await user.click(screen.getByRole('button', { name: 'Wurde komplett abgelehnt' }));
    expect(screen.getByText(/gilt die Rechnung als komplett abgelehnt/)).toBeVisible();
    await user.click(save());
    expect(refund).toHaveBeenCalledWith(
      'inv-1',
      expect.objectContaining({
        positions: [
          { id: 'a', refund_amount: 0 },
          { id: 'b', refund_amount: 0 },
        ],
      }),
    );
  });

  it('shows what is credited against the Selbstbehalt and what is paid out', () => {
    setup([line('a', 2080)]);
    expect(row('Davon vom Selbstbehalt abgezogen')).toHaveTextContent(/600,00\s€/);
    expect(row('Kommt aufs Konto')).toHaveTextContent(/1\.480,00\s€/);
    expect(row('Selbstbehalt 2026')).toHaveTextContent(/600,00\s€ von 600,00\s€/);
    expect(screen.queryByText(/Rückerstattung bleibt erhalten/)).not.toBeInTheDocument();
  });

  it('says that the premium refund is safe below the Selbstbehalt', () => {
    setup([line('a', 21.44)]);
    expect(row('Kommt aufs Konto')).toHaveTextContent(/0,00\s€/);
    expect(screen.getByText(/Rückerstattung bleibt erhalten/)).toBeVisible();
  });

  it('promises nothing when the other invoices are unknown', () => {
    setup([line('a', 40)], { history: null });
    expect(screen.queryByText('Kommt aufs Konto')).not.toBeInTheDocument();
    expect(save()).toBeEnabled();
  });

  it('takes an itemised statement line by line', async () => {
    const { user } = setup([
      line('a', 30, { goae_number: '1', description: 'Beratung' }),
      line('b', 10, { goae_number: '5' }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Je Position eintragen' }));
    const second = screen.getByLabelText(/^5/);
    await user.clear(second);
    expect(screen.queryByText('Kommt aufs Konto')).not.toBeInTheDocument();
    await user.type(second, '0');
    expect(screen.getByText(/10,00\s€ weniger als erwartet/)).toBeVisible();
    await user.click(save());
    expect(refund).toHaveBeenCalledWith(
      'inv-1',
      expect.objectContaining({
        positions: [
          { id: 'a', refund_amount: 30 },
          { id: 'b', refund_amount: 0 },
        ],
      }),
    );
  });

  it('carries the sum over when going back to one amount', async () => {
    const { user } = setup([line('a', 30, { goae_number: '1' }), line('b', 10)]);
    await user.click(screen.getByRole('button', { name: 'Je Position eintragen' }));
    await user.clear(screen.getByLabelText(/^1/));
    await user.type(screen.getByLabelText(/^1/), '12.5');
    await user.click(screen.getByRole('button', { name: 'Nur einen Betrag eintragen' }));
    expect(total().value).toBe('22.5');
  });

  it('keeps the form when saving fails', async () => {
    refund.mockRejectedValue(new Error('Serverfehler'));
    const { user, onSaved } = setup([line('a', 40)]);
    await user.click(save());
    expect(await screen.findByText('Serverfehler')).toBeVisible();
    expect(onSaved).not.toHaveBeenCalled();
    expect(save()).toBeEnabled();
  });

  it('moves on when the entry waits for the connection', async () => {
    refund.mockRejectedValue(new OfflineQueuedError({} as QueuedWrite));
    const { user, onSaved } = setup([line('a', 40)]);
    await user.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/^Offline/));
  });
});

describe('InvoiceRefundForm — correcting', () => {
  const STORED = [line('a', 30, { refund_amount: 7.25 }), line('b', 10, { refund_amount: 9 })];

  it('starts from what is stored and keeps the lines while the sum stays', async () => {
    const { user } = setup(STORED, {
      submission: 'erstattet',
      recorded: { id: 'sub-1', invoice_id: 'inv-1', refund_date: '2026-04-20' },
    });
    expect(total().value).toBe('16.25');
    expect(screen.getByLabelText('Abrechnung vom')).toHaveValue('2026-04-20');
    // Only the server knows how a correction shifts the other statements.
    expect(screen.queryByText('Kommt aufs Konto')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Notiz (optional)')).not.toBeInTheDocument();

    await user.click(save());
    expect(refund).toHaveBeenCalledWith('inv-1', {
      positions: [
        { id: 'a', refund_amount: 7.25 },
        { id: 'b', refund_amount: 9 },
      ],
      refund_date: '2026-04-20',
    });
  });

  // Issue #396: saving would have written today over the real date.
  it('blocks saving while the stored date is unknown', () => {
    setup(STORED, { submission: 'erstattet', recorded: undefined });
    expect(save()).toBeDisabled();
    expect(screen.getByLabelText('Abrechnung vom')).toBeDisabled();
  });

  it('offers today when there genuinely is no submission', () => {
    setup(STORED, { submission: 'erstattet', recorded: null });
    expect(screen.getByLabelText('Abrechnung vom')).toHaveValue(todayIso());
    expect(save()).toBeEnabled();
  });
});

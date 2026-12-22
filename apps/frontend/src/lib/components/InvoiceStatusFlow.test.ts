// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  InsuredPerson,
  InvoiceStatus,
  InvoiceWithPositions,
  InvoiceStatusEvent,
} from '@selbstbehalt/shared';

vi.mock('#lib/api/index.js', () => ({
  api: {
    invoices: {
      events: vi.fn().mockResolvedValue([]),
      changeReview: vi.fn().mockResolvedValue({}),
      changeClarification: vi.fn().mockResolvedValue({}),
      changePayment: vi.fn().mockResolvedValue({}),
      refund: vi.fn().mockResolvedValue({}),
      revertSubmission: vi.fn().mockResolvedValue({}),
      getSubmission: vi.fn().mockRejectedValue(new Error('not found')),
    },
    contracts: { get: vi.fn().mockResolvedValue({ policyholder_id: 'p-parent' }) },
    persons: { get: vi.fn().mockResolvedValue({ name: 'Thomas Berger' }) },
  },
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public readonly status: number = 0,
    ) {
      super(message);
    }
  },
}));

vi.mock('$app/navigation', () => ({
  goto: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('$app/paths', () => ({
  resolve: (pattern: string, params?: Record<string, string>) => {
    if (!params) return pattern;
    return pattern.replace(/\[(\w+)\]/g, (_, k) => params[k] ?? `[${k}]`);
  },
}));

// The reminder day comes from the settings store, which resolves the API base URL
// from this env module.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

import InvoiceStatusFlow from './InvoiceStatusFlow.svelte';
import { api, ApiError } from '#lib/api/index.js';
import { goto } from '$app/navigation';

const GROUND: InvoiceStatus = {
  review: 'neu',
  clarification: 'keine_rückfrage',
  payment: 'offen',
  submission: 'nicht_eingereicht',
  asked_on: null,
  paid_on: null,
};

const BASE_INVOICE: InvoiceWithPositions = {
  id: 'inv-1',
  insured_person_id: 'ip-1',
  invoice_date: '2025-03-15',
  invoice_number: 'R-2025-042',
  provider_name: 'Dr. Mustermann',
  provider_type: 'arzt',
  total_amount: 100.0,
  eligible_amount: 80.0,
  self_paid_amount: 0,
  status: GROUND,
  notes: null,
  ocr_raw: null,
  created_at: '2025-03-15T10:00:00Z',
  positions: [
    {
      id: 'pos-1',
      invoice_id: 'inv-1',
      goae_number: '1',
      goae_category: 'GOÄ',
      quantity: 1,
      treatment_date: '2025-03-15',
      description: 'Beratung',
      multiplier: 2.3,
      base_amount: 4.66,
      charged_amount: 10.73,
      eligible_amount: 8.5,
      refund_amount: null,
      is_valid: true,
      flag_reason: null,
    },
  ],
};

/** Build a test invoice with a partial derived-status override. */
function inv(
  status: Partial<InvoiceStatus> = {},
  over: Partial<InvoiceWithPositions> = {},
): InvoiceWithPositions {
  return { ...BASE_INVOICE, status: { ...GROUND, ...status }, ...over };
}

describe('InvoiceStatusFlow — Prüfung track', () => {
  it('renders the badges of review, payment and submission', async () => {
    render(InvoiceStatusFlow, { props: { invoice: BASE_INVOICE, onChanged: vi.fn() } });
    expect(await screen.findByText('Neu')).toBeInTheDocument();
    expect(screen.getByText('Offen')).toBeInTheDocument();
    expect(screen.getByText('Nicht eingereicht')).toBeInTheDocument();
  });

  it('marks the invoice geprüft', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(InvoiceStatusFlow, { props: { invoice: BASE_INVOICE, onChanged } });

    await user.click(await screen.findByRole('button', { name: 'Als geprüft markieren' }));

    await waitFor(() =>
      expect(api.invoices.changeReview).toHaveBeenCalledWith('inv-1', { status: 'geprüft' }),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it('takes the review back to neu when nothing else has progressed', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Prüfung zurücknehmen' }));

    await waitFor(() =>
      expect(api.invoices.changeReview).toHaveBeenCalledWith('inv-1', { status: 'neu' }),
    );
  });

  it('disables "Prüfung zurücknehmen" once the invoice is paid', async () => {
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', payment: 'bezahlt' }), onChanged: vi.fn() },
    });
    expect(await screen.findByRole('button', { name: 'Prüfung zurücknehmen' })).toBeDisabled();
  });
});

describe('InvoiceStatusFlow — Klärung track', () => {
  const FLAGGED: Partial<InvoiceWithPositions> = {
    positions: [
      {
        ...BASE_INVOICE.positions[0]!,
        goae_number: '6',
        multiplier: 3.5,
        is_valid: false,
        flag_reason: 'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOÄ).',
      },
    ],
  };
  const CHILD: InsuredPerson = {
    id: 'ip-1',
    person_id: 'p-child',
    person_name: 'Emma Berger',
    contract_id: 'c-1',
    kvnr: null,
    tariff_name: null,
    monthly_premium: 100,
    self_retention: 0,
    bre_structure: null,
    included_benefits: null,
    start_date: null,
    end_date: null,
    notes: null,
    created_at: '2025-01-01T00:00:00Z',
  };
  const asked: Partial<InvoiceStatus> = {
    review: 'geprüft',
    clarification: 'in_klärung',
    asked_on: '2025-03-20',
  };

  function renderFlow(
    status: Partial<InvoiceStatus>,
    over: Partial<InvoiceWithPositions> = FLAGGED,
  ) {
    const onChanged = vi.fn();
    render(InvoiceStatusFlow, {
      props: { invoice: inv(status, over), insuredPerson: CHILD, onChanged },
    });
    return onChanged;
  }

  it('stays away while nothing is flagged and nobody was asked', async () => {
    renderFlow({ review: 'geprüft' }, {});
    expect(await screen.findByRole('button', { name: 'Als bezahlt markieren' })).toBeVisible();
    expect(screen.queryByText('Klärung mit der Praxis')).not.toBeInTheDocument();
  });

  it('puts the question first and lets paying and submitting step back', async () => {
    renderFlow({ review: 'geprüft' });
    expect(await screen.findByRole('button', { name: 'Praxis fragen' })).toBeEnabled();
    expect(screen.getByText('Ziffer 6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trotzdem als bezahlt markieren' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Trotzdem einreichen …' })).toBeEnabled();
  });

  it('offers an editable text signed by the Versicherungsnehmer and records the question', async () => {
    const user = userEvent.setup();
    const onChanged = renderFlow({ review: 'geprüft' });

    await user.click(await screen.findByRole('button', { name: 'Praxis fragen' }));
    const field = await screen.findByLabelText<HTMLTextAreaElement>('Text für die Praxis');
    expect(field.value).toContain('Rechnung R-2025-042 vom 15.03.2025 für Emma Berger');
    expect(field.value).toContain('Bis dahin warte ich mit der Zahlung.');
    expect(field.value).toMatch(/Thomas Berger$/);

    await user.click(screen.getByRole('button', { name: 'Ich habe nachgefragt' }));
    await waitFor(() =>
      expect(api.invoices.changeClarification).toHaveBeenCalledWith('inv-1', {
        status: 'in_klärung',
        note: undefined,
      }),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it('copies the text as edited', async () => {
    const user = userEvent.setup();
    renderFlow({ review: 'geprüft' });
    await user.click(await screen.findByRole('button', { name: 'Praxis fragen' }));
    const field = await screen.findByLabelText('Text für die Praxis');
    await user.clear(field);
    await user.type(field, 'Meine Frage');
    await user.click(screen.getByRole('button', { name: 'Text kopieren' }));

    expect(await screen.findByText('Text kopiert.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('Meine Frage');
  });

  it('keeps the text usable when the sender cannot be loaded', async () => {
    vi.mocked(api.contracts.get).mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderFlow({ review: 'geprüft' });
    await user.click(await screen.findByRole('button', { name: 'Praxis fragen' }));
    const field = await screen.findByLabelText<HTMLTextAreaElement>('Text für die Praxis');
    expect(field.value).toMatch(/Emma Berger$/);
  });

  it('shows since when the answer is outstanding and takes the question back', async () => {
    const user = userEvent.setup();
    renderFlow(asked);
    expect(await screen.findByText('In Klärung')).toBeInTheDocument();
    expect(screen.getByText('gefragt am 20.03.2025')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rückfrage zurücknehmen' }));
    await waitFor(() =>
      expect(api.invoices.changeClarification).toHaveBeenCalledWith('inv-1', {
        status: 'keine_rückfrage',
        note: undefined,
      }),
    );
  });

  it('names the day the app reminds of the payment', async () => {
    renderFlow(asked, { ...FLAGGED, payment_due_date: '2099-01-31' });
    expect(await screen.findByText(/erinnert dich die App ab 24\.01\.2099/)).toBeInTheDocument();
  });

  it.each([
    [/^Die Rechnung stimmt so/, 'geklärt', 'Rechnung stimmt laut Praxis'],
    [/^Praxis ändert nichts/, 'strittig', 'Praxis ändert nichts'],
  ])('records the answer %s', async (name, status, note) => {
    const user = userEvent.setup();
    renderFlow(asked);
    await user.click(await screen.findByRole('button', { name: 'Antwort eintragen' }));
    await user.click(screen.getByRole('button', { name }));
    await waitFor(() =>
      expect(api.invoices.changeClarification).toHaveBeenCalledWith('inv-1', { status, note }),
    );
  });

  it('leads a corrected invoice into this one instead of a second record', async () => {
    const user = userEvent.setup();
    renderFlow(asked);
    await user.click(await screen.findByRole('button', { name: 'Antwort eintragen' }));
    expect(screen.getByRole('link', { name: /^Neue Rechnung ist da/ })).toHaveAttribute(
      'href',
      '/invoices/inv-1/edit?replace=1',
    );
  });

  it('does not offer the replacement while the invoice is locked by a payment', async () => {
    const user = userEvent.setup();
    renderFlow({ ...asked, payment: 'bezahlt', paid_on: '2025-04-01' });
    await user.click(await screen.findByRole('button', { name: 'Antwort eintragen' }));
    expect(screen.queryByRole('link', { name: /^Neue Rechnung ist da/ })).not.toBeInTheDocument();
    expect(screen.getByText(/nimm zuerst Zahlung und Einreichung zurück/)).toBeInTheDocument();
  });

  it('makes paying the next step again once answered, and allows asking again', async () => {
    renderFlow({ review: 'geprüft', clarification: 'strittig' });
    expect(await screen.findByText('Strittig')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Als bezahlt markieren' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Erneut nachfragen' })).toBeEnabled();
  });
});

describe('InvoiceStatusFlow — Bezahlung track', () => {
  it('is gated behind the review step', async () => {
    render(InvoiceStatusFlow, { props: { invoice: BASE_INVOICE, onChanged: vi.fn() } });
    await screen.findByText('Neu');
    expect(screen.queryByRole('button', { name: 'Als bezahlt markieren' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Erst nach der Prüfung möglich.').length).toBeGreaterThan(0);
  });

  it('records a payment with its date once geprüft', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Als bezahlt markieren' }));
    await user.click(await screen.findByRole('button', { name: 'Speichern' }));

    await waitFor(() =>
      expect(api.invoices.changePayment).toHaveBeenCalledWith(
        'inv-1',
        expect.objectContaining({ status: 'bezahlt' }),
      ),
    );
  });

  it('reverts a payment', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: {
        invoice: inv({ review: 'geprüft', payment: 'bezahlt', paid_on: '2026-07-01' }),
        onChanged: vi.fn(),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Zahlung zurücknehmen' }));

    await waitFor(() =>
      expect(api.invoices.changePayment).toHaveBeenCalledWith('inv-1', { status: 'offen' }),
    );
  });
});

describe('InvoiceStatusFlow — Einreichung / Erstattung track', () => {
  it('navigates to the submit page from "Einreichen …"', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Einreichen …' }));

    await waitFor(() => expect(goto).toHaveBeenCalledWith('/invoices/inv-1/submit'));
  });

  it('can submit before the invoice is paid (parallel tracks)', async () => {
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft' }), onChanged: vi.fn() },
    });
    // Payment still offen, yet "Einreichen …" is available.
    expect(await screen.findByRole('button', { name: 'Einreichen …' })).toBeInTheDocument();
    expect(screen.getByText('Offen')).toBeInTheDocument();
  });

  it('replaces the primary action when the tariff reimburses nothing', async () => {
    // Pure Hilfsmittel-Rechnung: eligible_amount = 0. Submitting is pointless, so the
    // track says so — but stays available, since the user may still want the insurer's
    // own verdict on record.
    render(InvoiceStatusFlow, {
      props: {
        invoice: inv({ review: 'geprüft' }, { eligible_amount: 0 }),
        onChanged: vi.fn(),
      },
    });
    expect(await screen.findByText('Nicht erstattungsfähig')).toBeInTheDocument();
    expect(
      screen.getByText('Der Tarif erstattet für diese Rechnung nichts — Einreichen entfällt.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Einreichen …' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trotzdem einreichen …' })).toBeInTheDocument();
  });

  it('keeps the ordinary submit action when the tariff is merely unknown (null)', async () => {
    render(InvoiceStatusFlow, {
      props: {
        invoice: inv({ review: 'geprüft' }, { eligible_amount: null }),
        onChanged: vi.fn(),
      },
    });
    expect(await screen.findByRole('button', { name: 'Einreichen …' })).toBeInTheDocument();
  });

  it('opens the refund form (category mode) from "Erstattung erfassen"', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));

    expect(await screen.findByText('Erstattungsbeträge erfassen')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Je Kategorie' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Je Position' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erstattung speichern' })).toBeInTheDocument();
  });

  it('pre-fills the category amount with the category eligible sum in category mode', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));

    const input = await screen.findByLabelText(/Erstattungsbetrag für Kategorie Ambulant/);
    expect((input as HTMLInputElement).value).toBe('8.5');
  });

  it('distributes the category amount onto positions when submitting in category mode', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    const invoice = inv(
      { review: 'geprüft', submission: 'eingereicht' },
      {
        positions: [
          { ...BASE_INVOICE.positions[0]!, id: 'pos-1', eligible_amount: 30, charged_amount: 40 },
          {
            ...BASE_INVOICE.positions[0]!,
            id: 'pos-2',
            goae_number: '5',
            eligible_amount: 10,
            charged_amount: 20,
          },
        ],
      },
    );
    render(InvoiceStatusFlow, { props: { invoice, onChanged } });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));
    const input = await screen.findByLabelText(/Erstattungsbetrag für Kategorie Ambulant/);
    await user.clear(input);
    await user.type(input, '20');
    await user.click(screen.getByRole('button', { name: 'Erstattung speichern' }));

    await waitFor(() =>
      expect(api.invoices.refund).toHaveBeenCalledWith(
        'inv-1',
        expect.objectContaining({
          positions: [
            { id: 'pos-1', refund_amount: 15 },
            { id: 'pos-2', refund_amount: 5 },
          ],
        }),
      ),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it('switches to per-position entry and submits per-position amounts', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));
    await user.click(screen.getByRole('tab', { name: 'Je Position' }));

    const input = await screen.findByLabelText(/Erstattungsbetrag für Position 1/);
    expect((input as HTMLInputElement).value).toBe('8.5');

    await user.click(screen.getByRole('button', { name: 'Erstattung speichern' }));
    await waitFor(() =>
      expect(api.invoices.refund).toHaveBeenCalledWith(
        'inv-1',
        expect.objectContaining({ positions: [{ id: 'pos-1', refund_amount: 8.5 }] }),
      ),
    );
  });

  it('closes the refund form when Abbrechen is clicked', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));
    expect(screen.getByText('Erstattungsbeträge erfassen')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));

    expect(screen.queryByText('Erstattungsbeträge erfassen')).not.toBeInTheDocument();
  });

  it('shows edit/delete but no "Erstattung erfassen" for an already-reimbursed invoice', async () => {
    render(InvoiceStatusFlow, {
      props: {
        invoice: inv(
          { review: 'geprüft', submission: 'erstattet' },
          { positions: [{ ...BASE_INVOICE.positions[0]!, refund_amount: 7.25 }] },
        ),
        onChanged: vi.fn(),
      },
    });
    await waitFor(() => expect(screen.getByText('Erstattet')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Erstattung bearbeiten' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Erstattung erfassen' })).not.toBeInTheDocument();
  });

  it('deletes the submission when confirmed', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged },
    });

    await user.click(await screen.findByRole('button', { name: 'Einreichung löschen' }));
    await user.click(await screen.findByRole('button', { name: 'Ja, löschen' }));

    await waitFor(() => expect(api.invoices.revertSubmission).toHaveBeenCalledWith('inv-1', {}));
    expect(onChanged).toHaveBeenCalled();
  });

  it('opens the refund form pre-filled for editing from "Erstattung bearbeiten"', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: {
        invoice: inv(
          { review: 'geprüft', submission: 'erstattet' },
          { positions: [{ ...BASE_INVOICE.positions[0]!, refund_amount: 7.25 }] },
        ),
        onChanged: vi.fn(),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung bearbeiten' }));

    expect(await screen.findByText('Erstattungsbeträge korrigieren')).toBeInTheDocument();
    const input = await screen.findByLabelText(/Erstattungsbetrag für Kategorie Ambulant/);
    expect((input as HTMLInputElement).value).toBe('7.25');
    expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toBeInTheDocument();
  });

  // Issue #396: the date field is pre-filled with today before the stored date is
  // fetched. A read failure other than 404 used to be swallowed, so the form
  // offered today — and saving wrote it over the real refund date.
  it('blocks saving when the stored refund date could not be read', async () => {
    const user = userEvent.setup();
    vi.mocked(api.invoices.getSubmission).mockRejectedValueOnce(new ApiError('Bad Gateway', 502));

    render(InvoiceStatusFlow, {
      props: {
        invoice: inv(
          { review: 'geprüft', submission: 'erstattet' },
          { positions: [{ ...BASE_INVOICE.positions[0]!, refund_amount: 7.25 }] },
        ),
        onChanged: vi.fn(),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung bearbeiten' }));

    const date = await screen.findByLabelText('Erstattungsdatum');
    await waitFor(() => expect((date as HTMLInputElement).value).toBe(''));
    expect(screen.getByText(/Speichern gesperrt/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toBeDisabled();
  });

  it('keeps the sane default when there genuinely is no submission (404)', async () => {
    const user = userEvent.setup();
    vi.mocked(api.invoices.getSubmission).mockRejectedValueOnce(new ApiError('Not Found', 404));

    render(InvoiceStatusFlow, {
      props: {
        invoice: inv(
          { review: 'geprüft', submission: 'erstattet' },
          { positions: [{ ...BASE_INVOICE.positions[0]!, refund_amount: 7.25 }] },
        ),
        onChanged: vi.fn(),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung bearbeiten' }));

    const date = await screen.findByLabelText('Erstattungsdatum');
    expect((date as HTMLInputElement).value).not.toBe('');
    expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toBeEnabled();
  });
});

describe('InvoiceStatusFlow — history & errors', () => {
  it('loads and displays status event history with track labels', async () => {
    const events: InvoiceStatusEvent[] = [
      {
        id: 'ev-1',
        invoice_id: 'inv-1',
        track: 'review',
        status: 'neu',
        changed_at: '2025-03-15T10:00:00Z',
        note: null,
      },
      {
        id: 'ev-2',
        invoice_id: 'inv-1',
        track: 'review',
        status: 'geprüft',
        changed_at: '2025-03-16T09:00:00Z',
        note: 'Belege geprüft',
      },
    ];
    vi.mocked(api.invoices.events).mockResolvedValueOnce(events);

    render(InvoiceStatusFlow, { props: { invoice: BASE_INVOICE, onChanged: vi.fn() } });

    await waitFor(() => expect(screen.getByText('Statusverlauf')).toBeInTheDocument());
    expect(screen.getByText('Belege geprüft')).toBeInTheDocument();
  });

  it('shows an error alert when a review change fails', async () => {
    vi.mocked(api.invoices.changeReview).mockRejectedValueOnce(new Error('Netzwerkfehler'));
    const user = userEvent.setup();

    render(InvoiceStatusFlow, { props: { invoice: BASE_INVOICE, onChanged: vi.fn() } });

    await user.click(await screen.findByRole('button', { name: 'Als geprüft markieren' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Netzwerkfehler');
  });

  it('shows an error alert when the refund API call fails', async () => {
    vi.mocked(api.invoices.refund).mockRejectedValueOnce(new Error('Erstattungsfehler'));
    const user = userEvent.setup();

    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));
    await user.click(screen.getByRole('button', { name: 'Erstattung speichern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Erstattungsfehler');
  });

  it('shows "Keine Positionen vorhanden" in refund form when invoice has no positions', async () => {
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: {
        invoice: inv({ review: 'geprüft', submission: 'eingereicht' }, { positions: [] }),
        onChanged: vi.fn(),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Erstattung erfassen' }));

    expect(await screen.findByText('Keine Positionen vorhanden.')).toBeInTheDocument();
  });

  it('shows an error alert when the submission revert fails', async () => {
    vi.mocked(api.invoices.revertSubmission).mockRejectedValueOnce(new Error('Revert-Fehler'));
    const user = userEvent.setup();
    render(InvoiceStatusFlow, {
      props: { invoice: inv({ review: 'geprüft', submission: 'eingereicht' }), onChanged: vi.fn() },
    });

    await user.click(await screen.findByRole('button', { name: 'Einreichung löschen' }));
    await user.click(await screen.findByRole('button', { name: 'Ja, löschen' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Revert-Fehler');
  });
});

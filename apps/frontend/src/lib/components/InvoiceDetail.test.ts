// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import {
  fullCover,
  invoice as baseInvoice,
  invoiceStatus,
  position,
  provider,
  STEIGERUNG_FLAG_REASON,
} from '@selbstbehalt/shared/testing';
import type {
  InsuredPerson,
  InvoiceStatus,
  InvoiceWithPositions,
  Submission,
} from '@selbstbehalt/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api/index.js', () => ({
  api: {
    invoices: {
      events: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      changeReview: vi.fn(),
      changeClarification: vi.fn(),
      changePayment: vi.fn(),
      revertSubmission: vi.fn(),
    },
    contracts: { get: vi.fn() },
    persons: { get: vi.fn() },
    providers: { list: vi.fn(), get: vi.fn(), update: vi.fn() },
  },
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/paths', () => ({
  resolve: (pattern: string, params: Record<string, string> = {}) =>
    pattern.replace(/\[(\w+)\]/g, (_, key) => params[key] ?? `[${key}]`),
}));
// The settings store resolves the API base URL from this env module.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));
vi.mock('svelte-sonner', () => ({ toast: vi.fn() }));

import { toast } from 'svelte-sonner';
import { goto } from '$app/navigation';
import { api } from '#lib/api/index.js';
import type { InvoiceContext } from '#lib/api/invoice-context.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import type { QueuedWrite } from '#lib/offline/queue.js';
import InvoiceDetail from './InvoiceDetail.svelte';

const invoices = vi.mocked(api.invoices);
const providers = vi.mocked(api.providers);

const PERSON = {
  id: 'ip-1',
  person_id: 'p-child',
  person_name: 'Emma Berger',
  contract_id: 'c-1',
  self_retention: 300,
  monthly_premium: 100,
  bre_structure: null,
  included_benefits: fullCover('ambulant'),
  start_date: '2020-01-01',
} as InsuredPerson;

type InvoiceOver = Omit<Partial<InvoiceWithPositions>, 'status'> & {
  status?: Partial<InvoiceStatus>;
};

/** A checked invoice over 100 € that the tariff covers, due far in the future. */
function invoice({ status, positions, ...over }: InvoiceOver = {}): InvoiceWithPositions {
  return {
    ...baseInvoice({
      invoice_number: 'R-2026-042',
      eligible_amount: 100,
      payment_due_date: '2099-01-31',
      ...over,
    }),
    status: invoiceStatus({ review: 'geprüft', ...status }),
    positions: positions ?? [
      position({
        charged_amount: 100,
        eligible_amount: 100,
        benefit_category: 'ambulant',
        refund_amount: null,
      }),
    ],
  };
}

const FLAGGED = [
  position({ goae_number: '6', is_valid: false, flag_reason: STEIGERUNG_FLAG_REASON }),
];
const PAID = { payment: 'bezahlt', paid_on: '2026-04-01' } as const;

function setup(inv: InvoiceWithPositions, over: Partial<InvoiceContext> = {}) {
  const context: InvoiceContext = {
    invoice: inv,
    insuredPerson: PERSON,
    birthDate: null,
    history: [inv],
    submission: null,
    incomplete: false,
    ...over,
  };
  const callbacks = { onChanged: vi.fn().mockResolvedValue(undefined), onDeleted: vi.fn() };
  render(InvoiceDetail, { props: { context, ...callbacks } });
  return { user: userEvent.setup(), ...callbacks };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
/**
 * Opens the ⋯ menu and returns its entries by text: JSDOM positions nothing, so the
 * floating content stays `visibility: hidden` and has no accessible names.
 */
const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(button('Weitere Aktionen'));
  const items = await screen.findAllByRole('menuitem', { hidden: true });
  return new Map(items.map((item) => [item.textContent!.trim(), item]));
};
const pickFromMenu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  const items = await openMenu(user);
  expect([...items.keys()]).toContain(name);
  await user.click(items.get(name)!);
};

beforeEach(() => {
  vi.resetAllMocks();
  // A phone: the positions start folded.
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
  invoices.events.mockResolvedValue([]);
  vi.mocked(api.contracts.get).mockResolvedValue({ policyholder_id: 'p-parent' } as never);
  vi.mocked(api.persons.get).mockResolvedValue({ name: 'Thomas Berger' } as never);
  providers.get.mockResolvedValue(provider());
});

describe('InvoiceDetail — head', () => {
  it('says who and how much, and links to the person', () => {
    setup(invoice({ notes: 'Kontrolle in vier Wochen' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Dr. Mustermann' })).toBeVisible();
    expect(screen.getByText(/Nr\. R-2026-042/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Emma Berger' })).toHaveAttribute(
      'href',
      '/insured/ip-1',
    );
    expect(screen.getByText('Kontrolle in vier Wochen')).toBeVisible();
  });

  it('allows editing until money has moved', () => {
    setup(invoice());
    expect(screen.getByRole('link', { name: 'Rechnung bearbeiten' })).toHaveAttribute(
      'href',
      '/invoices/inv-1/edit',
    );
  });

  it('still shows an invoice whose person did not load', () => {
    setup(invoice(), { insuredPerson: null, history: null, incomplete: true });
    expect(screen.getByText('Ob es sich lohnt, ist nicht bekannt')).toBeVisible();
    expect(button('Als bezahlt markieren')).toBeEnabled();
  });
});

describe('InvoiceDetail — a locked invoice', () => {
  const openTexts = async (inv: InvoiceWithPositions) => {
    const result = setup(inv);
    expect(screen.queryByRole('link', { name: 'Rechnung bearbeiten' })).not.toBeInTheDocument();
    await result.user.click(button('Praxis und Notizen ändern'));
    expect(await screen.findByRole('dialog', { name: 'Rechnung ändern' })).toBeVisible();
    return result;
  };

  it('still corrects the practice and the notes', async () => {
    const { user, onChanged } = await openTexts(
      invoice({ provider_name: 'Kllnik am Pork', notes: 'alt', status: PAID }),
    );
    await user.clear(screen.getByLabelText('Praxis'));
    await user.type(screen.getByLabelText('Praxis'), ' Klinik am Park ');
    await user.clear(screen.getByRole('textbox', { name: 'Notizen' }));
    await user.click(button('Speichern'));

    expect(invoices.update).toHaveBeenCalledWith('inv-1', {
      provider_name: 'Klinik am Park',
      notes: null,
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Rechnung geändert.')).toBeInTheDocument();
  });

  it('asks whether a new name is meant for the other invoices of the practice too', async () => {
    providers.list.mockResolvedValue([provider({ name: 'Kllnik am Pork', invoice_count: 3 })]);
    const { user } = await openTexts(invoice({ provider_name: 'Kllnik am Pork', status: PAID }));
    await user.clear(screen.getByLabelText('Praxis'));
    await user.type(screen.getByLabelText('Praxis'), 'Klinik am Park');
    expect(await screen.findByText(/steht noch auf 2 anderen Rechnungen/)).toBeVisible();
    // Only misread, so the correction most likely goes for all of them.
    expect(button('Überall ändern')).toHaveAttribute('aria-pressed', 'true');

    await user.click(button('Nur hier'));
    expect(screen.getByText('„Klinik am Park“ wird als neue Praxis angelegt.')).toBeVisible();
    await user.click(button('Speichern'));
    expect(invoices.update).toHaveBeenCalledWith('inv-1', {
      provider_name: 'Klinik am Park',
      rename_provider: false,
      notes: null,
    });
  });

  it('does not save an empty name, and keeps the texts when saving fails', async () => {
    const { user, onChanged } = await openTexts(invoice({ status: PAID }));
    await user.clear(screen.getByLabelText('Praxis'));
    await user.click(button('Speichern'));
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte den Namen der Praxis eingeben.');
    expect(invoices.update).not.toHaveBeenCalled();

    invoices.update.mockRejectedValue(new Error('Serverfehler'));
    await user.type(screen.getByLabelText('Praxis'), 'Praxis Nord');
    await user.click(button('Speichern'));
    expect(await screen.findByText('Serverfehler')).toBeVisible();
    expect(screen.getByLabelText('Praxis')).toHaveValue('Praxis Nord');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('keeps an offline change for later', async () => {
    invoices.update.mockRejectedValue(new OfflineQueuedError({} as QueuedWrite));
    const { user } = await openTexts(invoice({ status: PAID }));
    await user.click(button('Speichern'));
    await waitFor(() => expect(toast).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says why the rest is locked and takes the payment back', async () => {
    const { user, onChanged } = await openTexts(invoice({ status: PAID }));
    expect(screen.getByText(/gesperrt, weil die Rechnung bezahlt ist/)).toBeVisible();
    await user.click(button('Zahlung zurücknehmen'));

    expect(invoices.changePayment).toHaveBeenCalledWith('inv-1', { status: 'offen' });
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });

  it('asks before it deletes the submission', async () => {
    const { user } = await openTexts(invoice({ status: { ...PAID, submission: 'eingereicht' } }));
    await user.click(button('Einreichung löschen'));
    expect(await screen.findByRole('alertdialog', { name: 'Einreichung löschen?' })).toBeVisible();
    expect(invoices.revertSubmission).not.toHaveBeenCalled();
  });
});

describe('InvoiceDetail — next step', () => {
  it('marks the invoice as checked, reloads it and says so', async () => {
    const { user, onChanged } = setup(invoice({ status: { review: 'neu' } }));
    await user.click(button('Als geprüft markieren'));

    expect(invoices.changeReview).toHaveBeenCalledWith('inv-1', { status: 'geprüft' });
    expect(onChanged).toHaveBeenCalledOnce();
    expect(await screen.findByText('Als geprüft gespeichert.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('records the payment', async () => {
    const { user, onChanged } = setup(invoice({ eligible_amount: 0 }));
    invoices.changePayment.mockResolvedValue(invoice({ status: PAID }));
    await user.click(button('Als bezahlt markieren'));
    await user.click(await screen.findByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(goto).not.toHaveBeenCalled();
  });

  it('starts paying with the transfer once the IBAN is known, and reloads when it changes', async () => {
    const inv = invoice({ iban: 'DE89370400440532013000' });
    invoices.list.mockResolvedValue([inv]);
    invoices.update.mockResolvedValue(inv);
    const { user, onChanged } = setup(inv);
    await user.click(button('Überweisen'));
    await user.click(await screen.findByRole('button', { name: 'Überweisungsdaten ändern' }));
    await user.click(await screen.findByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(await screen.findByRole('img', { name: 'GiroCode' })).toBeInTheDocument();
  });

  it('leads on from the payment to submitting', async () => {
    const { user, onChanged } = setup(invoice());
    invoices.changePayment.mockResolvedValue(invoice({ status: PAID }));
    await user.click(button('Als bezahlt markieren'));
    await user.click(await screen.findByRole('button', { name: /weiter zum Einreichen/ }));

    await waitFor(() => expect(goto).toHaveBeenCalledWith('/invoices/inv-1/submit'));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('links to the pages for submitting and for the statement', () => {
    setup(invoice({ status: { submission: 'eingereicht' } }));
    expect(screen.getByRole('link', { name: 'Ändern: Eingereicht' })).toHaveAttribute(
      'href',
      '/invoices/inv-1/submit',
    );
    expect(screen.getByRole('link', { name: 'Eintragen: Nicht abgerechnet' })).toHaveAttribute(
      'href',
      '/invoices/inv-1/refund',
    );
  });

  it('shows why a change failed', async () => {
    const { user, onChanged } = setup(invoice({ status: { review: 'neu' } }));
    invoices.changeReview.mockRejectedValue(new Error('Serverfehler'));
    await user.click(button('Als geprüft markieren'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Serverfehler');
    expect(onChanged).not.toHaveBeenCalled();
    expect(button('Als geprüft markieren')).toBeEnabled();
  });

  it('says so when a change waits for the connection', async () => {
    const { user } = setup(invoice({ status: { review: 'neu' } }));
    invoices.changeReview.mockRejectedValue(new OfflineQueuedError({} as QueuedWrite));
    await user.click(button('Als geprüft markieren'));

    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(/^Offline/)));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('InvoiceDetail — Klärung', () => {
  const ASKED = { clarification: 'in_klärung', asked_on: '2026-03-20' } as const;

  it('stays away while nothing is flagged and nobody was asked', () => {
    setup(invoice());
    expect(screen.queryByText('Nicht geklärt')).not.toBeInTheDocument();
  });

  it('offers an editable text signed by the Versicherungsnehmer and records the question', async () => {
    const { user, onChanged } = setup(invoice({ positions: FLAGGED }));
    expect(screen.getByText('Ziffer 6')).toBeVisible();
    await user.click(button('Praxis fragen'));

    const field = await screen.findByLabelText<HTMLTextAreaElement>('Text für die Praxis');
    expect(field.value).toContain('Rechnung R-2026-042 vom 15.03.2026 für Emma Berger');
    expect(field.value).toContain('Bis dahin warte ich mit der Zahlung.');
    expect(field.value).toMatch(/Thomas Berger$/);
    // The form has its own buttons.
    expect(screen.queryByRole('button', { name: 'Praxis fragen' })).not.toBeInTheDocument();

    await user.click(button('Ich habe nachgefragt'));
    expect(invoices.changeClarification).toHaveBeenCalledWith('inv-1', { status: 'in_klärung' });
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });

  it('copies the text as edited', async () => {
    const { user } = setup(invoice({ positions: FLAGGED }));
    await user.click(button('Praxis fragen'));
    const field = await screen.findByLabelText('Text für die Praxis');
    await user.clear(field);
    await user.type(field, 'Meine Frage');
    await user.click(button('Text kopieren'));

    expect(await screen.findByText('Text kopiert.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('Meine Frage');
  });

  it('keeps the text usable when the sender cannot be loaded', async () => {
    vi.mocked(api.contracts.get).mockRejectedValue(new Error('offline'));
    const { user } = setup(invoice({ positions: FLAGGED }));
    await user.click(button('Praxis fragen'));
    const field = await screen.findByLabelText<HTMLTextAreaElement>('Text für die Praxis');
    expect(field.value).toMatch(/Emma Berger$/);
    await user.click(button('Abbrechen'));
    expect(button('Praxis fragen')).toBeVisible();
  });

  it('takes the edited text into a mail to the practice, or calls it', async () => {
    providers.get.mockResolvedValue(
      provider({ phone: '030 / 23125-410', email: 'info@praxis.example' }),
    );
    const { user } = setup(invoice({ positions: FLAGGED }));
    await user.click(button('Praxis fragen'));
    const field = await screen.findByLabelText('Text für die Praxis');
    await user.clear(field);
    await user.type(field, 'Meine Frage');

    expect(providers.get).toHaveBeenCalledWith('prov-1');
    expect(screen.getByRole('link', { name: 'In E-Mail öffnen' })).toHaveAttribute(
      'href',
      'mailto:info@praxis.example?subject=R%C3%BCckfrage%20zu%20Ihrer%20Rechnung%20R-2026-042' +
        '%20vom%2015.03.2026&body=Meine%20Frage',
    );
    expect(screen.getByRole('link', { name: 'Anrufen, 030 / 23125-410' })).toHaveAttribute(
      'href',
      'tel:03023125410',
    );
    expect(
      screen.queryByRole('button', { name: 'Telefon oder E-Mail eintragen' }),
    ).not.toBeInTheDocument();
  });

  it('copies a text that is too long for the mail link', async () => {
    providers.get.mockResolvedValue(provider({ email: 'info@praxis.example' }));
    const { user } = setup(invoice({ positions: FLAGGED }));
    await user.click(button('Praxis fragen'));
    const field = await screen.findByLabelText('Text für die Praxis');
    const long = 'ä'.repeat(400);
    await user.clear(field);
    await user.click(field);
    await user.paste(long);
    const link = screen.getByRole('link', { name: 'In E-Mail öffnen' });
    expect(link.getAttribute('href')).not.toContain('body=');
    link.addEventListener('click', (event) => event.preventDefault()); // JSDOM cannot navigate.
    await user.click(link);

    expect(await screen.findByText(/deshalb kopiert/)).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(long);
  });

  it('lets a missing contact be entered without losing the text', async () => {
    const { user, onChanged } = setup(invoice({ positions: FLAGGED }));
    providers.list.mockResolvedValue([]);
    await user.click(button('Praxis fragen'));
    const field = await screen.findByLabelText<HTMLTextAreaElement>('Text für die Praxis');
    await user.clear(field);
    await user.type(field, 'Meine Frage');
    await user.click(button('Telefon oder E-Mail eintragen'));
    await user.type(await screen.findByLabelText('E-Mail'), 'info@praxis.example');
    providers.get.mockResolvedValue(provider({ email: 'info@praxis.example' }));
    await user.click(button('Speichern'));

    expect(await screen.findByRole('link', { name: 'In E-Mail öffnen' })).toBeInTheDocument();
    expect(providers.update).toHaveBeenCalledWith(
      'prov-1',
      expect.objectContaining({ email: 'info@praxis.example' }),
    );
    expect(field.value).toBe('Meine Frage');
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('offers no contact when the practice cannot be loaded', async () => {
    providers.get.mockRejectedValue(new Error('offline'));
    const { user } = setup(invoice({ positions: FLAGGED }));
    await user.click(button('Praxis fragen'));
    expect(await screen.findByLabelText('Text für die Praxis')).toBeVisible();
    expect(button('Text kopieren')).toBeEnabled();
    // Not known is not the same as not entered.
    expect(
      screen.queryByRole('button', { name: 'Telefon oder E-Mail eintragen' }),
    ).not.toBeInTheDocument();
  });

  it('names the day the app reminds of the payment and shows the text again', async () => {
    const { user } = setup(invoice({ status: ASKED, positions: FLAGGED }));
    expect(screen.getByText(/erinnert dich die App ab 24\.01\.2099/)).toBeVisible();
    await user.click(button('Text ansehen'));
    expect(await screen.findByLabelText('Text für die Praxis')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Ich habe nachgefragt' })).not.toBeInTheDocument();
  });

  it.each([
    [/^Die Rechnung stimmt so/, 'geklärt', 'Rechnung stimmt laut Praxis'],
    [/^Praxis ändert nichts/, 'strittig', 'Praxis ändert nichts'],
  ])('records the answer %s', async (name, status, note) => {
    const { user } = setup(invoice({ status: ASKED, positions: FLAGGED }));
    await user.click(button('Antwort eintragen'));
    await user.click(button(name));
    expect(invoices.changeClarification).toHaveBeenCalledWith('inv-1', { status, note });
  });

  it('leads a corrected invoice into this one instead of a second record', async () => {
    const { user } = setup(invoice({ status: ASKED, positions: FLAGGED }));
    await user.click(button('Antwort eintragen'));
    expect(screen.getByRole('link', { name: /^Neue Rechnung ist da/ })).toHaveAttribute(
      'href',
      '/invoices/inv-1/edit?replace=1',
    );
  });

  it('does not offer the replacement while a payment locks the invoice', async () => {
    const { user } = setup(invoice({ status: { ...ASKED, ...PAID }, positions: FLAGGED }));
    await user.click(button('Antwort eintragen'));
    expect(screen.queryByRole('link', { name: /^Neue Rechnung ist da/ })).not.toBeInTheDocument();
    expect(screen.getByText(/nimm zuerst Zahlung und Einreichung zurück/)).toBeVisible();
  });
});

describe('InvoiceDetail — menu', () => {
  it.each([
    [
      'Prüfung zurücknehmen',
      {},
      () => expect(invoices.changeReview).toHaveBeenCalledWith('inv-1', { status: 'neu' }),
    ],
    [
      'Rückfrage zurücknehmen',
      { clarification: 'in_klärung' },
      () =>
        expect(invoices.changeClarification).toHaveBeenCalledWith('inv-1', {
          status: 'keine_rückfrage',
        }),
    ],
    [
      'Zahlung zurücknehmen',
      PAID,
      () => expect(invoices.changePayment).toHaveBeenCalledWith('inv-1', { status: 'offen' }),
    ],
  ] as const)('%s', async (name, status, expectCall) => {
    const { user, onChanged } = setup(invoice({ status }));
    await pickFromMenu(user, name);
    await waitFor(expectCall);
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });

  it('does not take the check back once the invoice is paid', async () => {
    const { user } = setup(invoice({ status: PAID }));
    const items = await openMenu(user);
    expect([...items.keys()]).toEqual(['Zahlung zurücknehmen', 'Rechnung löschen']);
  });

  it.each([
    ['eingereicht', 'Einreichung löschen', 'Einreichung löschen?'],
    ['erstattet', 'Abrechnung löschen', 'Abrechnung löschen?'],
  ] as const)('asks before it deletes what was entered (%s)', async (submission, item, title) => {
    const { user, onChanged } = setup(invoice({ status: { ...PAID, submission } }));
    await pickFromMenu(user, item);
    const dialog = await screen.findByRole('alertdialog', { name: title });
    expect(invoices.revertSubmission).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Ja, löschen' }));
    expect(invoices.revertSubmission).toHaveBeenCalledWith('inv-1', {});
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  });

  it('deletes the invoice after asking', async () => {
    const { user, onDeleted } = setup(invoice());
    await pickFromMenu(user, 'Rechnung löschen');
    const dialog = await screen.findByRole('alertdialog', { name: 'Rechnung löschen?' });
    await user.click(within(dialog).getByRole('button', { name: 'Ja, löschen' }));
    expect(invoices.remove).toHaveBeenCalledWith('inv-1');
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  });

  it('keeps the question open and says why deleting failed', async () => {
    invoices.remove.mockRejectedValue(new Error('Serverfehler'));
    const { user, onDeleted } = setup(invoice());
    await pickFromMenu(user, 'Rechnung löschen');
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Ja, löschen' }));
    expect(await within(dialog).findByText('Serverfehler')).toBeVisible();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});

describe('InvoiceDetail — amounts', () => {
  it('names what the tariff leaves out', () => {
    const inv = invoice({
      eligible_amount: 100,
      positions: [
        position({ charged_amount: 100, benefit_category: 'ambulant' }),
        position({
          id: 'pos-2',
          goae_category: 'Arznei-/Hilfsmittel',
          charged_amount: 40,
          benefit_category: 'hilfsmittel',
        }),
      ],
    });
    setup(inv);
    expect(screen.getByText('Davon erstattungsfähig')).toBeVisible();
    expect(screen.getByText(/^Hilfsmittel: 40,00\s€, /)).toBeVisible();
    expect(screen.queryByText(/Nach dem aktuellen Tarif/)).not.toBeInTheDocument();
  });

  it('points out an amount the current tariff no longer yields', () => {
    setup(invoice({ eligible_amount: 80 }));
    expect(screen.getByText(/Nach dem aktuellen Tarif wären es 100,00\s€/)).toBeVisible();
  });

  it('does not recompute from incomplete data', () => {
    setup(invoice({ eligible_amount: 80 }), { incomplete: true });
    expect(screen.queryByText(/Nach dem aktuellen Tarif/)).not.toBeInTheDocument();
  });

  it('shows after the statement what stays with the user', () => {
    setup(
      invoice({
        status: { ...PAID, submission: 'erstattet' },
        self_paid_amount: 100,
        positions: [position({ charged_amount: 100, refund_amount: 90 })],
      }),
    );
    const row = (label: string) => screen.getByText(label).parentElement;
    expect(row('Vom Selbstbehalt abgezogen')).toHaveTextContent(/90,00\s€/);
    expect(row('Nicht anerkannt')).toHaveTextContent(/10,00\s€/);
    expect(row('Selbst getragen')).toHaveTextContent(/100,00\s€/);
  });
});

describe('InvoiceDetail — follow-ups', () => {
  const sibling = (n: number) =>
    invoice({ id: `inv-${n}`, provider_name: `Praxis ${n}`, status: PAID });

  it('lists what has to follow once submitting pays off', async () => {
    const inv = invoice({
      status: { ...PAID, submission: 'eingereicht' },
      eligible_amount: 500,
      positions: [position({ charged_amount: 500, eligible_amount: 500 })],
    });
    const { user } = setup(inv, { history: [inv, ...[2, 3, 4, 5, 6, 7].map(sibling)] });
    const region = screen.getByRole('region', { name: 'Diese 6 jetzt nachreichen' });
    expect(region).toHaveTextContent(/zusammen sind 600,00\s€ erstattungsfähig/);
    expect(within(region).getByRole('link', { name: 'Einreichen: Praxis 2' })).toHaveAttribute(
      'href',
      '/invoices/inv-2/submit',
    );
    expect(within(region).queryByText('Praxis 7')).not.toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: '1 weitere anzeigen' }));
    expect(within(region).getByText('Praxis 7')).toBeVisible();
  });

  it('says nothing below the Selbstbehalt', () => {
    const inv = invoice({ status: { ...PAID, submission: 'eingereicht' } });
    setup(inv, { history: [inv, sibling(2)] });
    expect(screen.queryByText(/jetzt nachreichen/)).not.toBeInTheDocument();
  });
});

describe('InvoiceDetail — positions and history', () => {
  it('folds the positions of a checked invoice', async () => {
    const { user } = setup(
      invoice({
        positions: [
          position({
            description: 'Beratung',
            quantity: 2,
            charged_amount: 21.44,
            refund_amount: 10,
          }),
          position({ id: 'pos-2', multiplier: 1, refund_amount: 0 }),
        ],
      }),
    );
    expect(screen.getByText(/Beratung/)).not.toBeVisible();
    await user.click(button('2 Positionen'));
    expect(screen.getByText(/Beratung/)).toBeVisible();
    expect(screen.getByText(/15\.03\.2026 · 4,66\s€ × 2,30 × 2/)).toBeVisible();
    expect(screen.getByText(/anerkannt 10,00\s€/)).toBeVisible();
    expect(screen.getByText('abgelehnt')).toBeVisible();
  });

  it('shows them, with every flag, while the invoice still has to be checked', () => {
    setup(invoice({ status: { review: 'neu' }, positions: FLAGGED }));
    expect(button('1 Position')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText(STEIGERUNG_FLAG_REASON)).toHaveLength(2);
  });

  it('loads the history when it is opened', async () => {
    invoices.events.mockResolvedValue([
      {
        id: 'ev-2',
        invoice_id: 'inv-1',
        track: 'payment',
        status: 'bezahlt',
        changed_at: '2026-04-01T00:00:00.000Z',
        note: null,
      },
      {
        id: 'ev-1',
        invoice_id: 'inv-1',
        track: 'review',
        status: 'geprüft',
        changed_at: '2026-03-16T09:30:00.000Z',
        note: 'Prüfung abgeschlossen',
      },
    ]);
    const { user } = setup(invoice({ status: PAID }));
    expect(invoices.events).not.toHaveBeenCalled();
    await user.click(button('Verlauf'));

    const [payment, review] = await screen
      .findAllByRole('listitem')
      .then((items) => items.filter((item) => /^(Zahlung|Prüfung)/.test(item.textContent!.trim())));
    // The day the user entered, without an invented time.
    expect(payment).toHaveTextContent(/01\.04\.2026$/);
    expect(review).toHaveTextContent(/16\.03\.2026, \d\d:30 Prüfung abgeschlossen$/);
  });

  it('offers to try again when the history does not load', async () => {
    invoices.events.mockRejectedValueOnce(new Error('offline'));
    const { user } = setup(invoice());
    await user.click(button('Verlauf'));
    await user.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(invoices.events).toHaveBeenCalledTimes(2);
  });
});

describe('InvoiceDetail — submission', () => {
  it('shows when and how it was submitted', () => {
    setup(invoice({ status: { submission: 'eingereicht' } }), {
      submission: {
        id: 'sub-1',
        invoice_id: 'inv-1',
        submitted_at: '2026-04-02T10:00:00.000Z',
        submitted_via: 'email',
      } satisfies Submission,
    });
    expect(screen.getByText('Am 02.04.2026 per E-Mail')).toBeVisible();
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { todayIso, type Invoice } from '@selbstbehalt/shared';
import { billingService, invoice, provider } from '@selbstbehalt/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api/index.js', () => ({
  api: {
    invoices: { changePayment: vi.fn(), list: vi.fn(), update: vi.fn() },
    providers: { get: vi.fn() },
    billingServices: { get: vi.fn() },
  },
}));

import { api } from '#lib/api/index.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import type { QueuedWrite } from '#lib/offline/queue.js';
import PaymentDialog from './PaymentDialog.svelte';

const INVOICE = invoice({
  provider_name: 'Zahnarztpraxis am Markt',
  invoice_number: 'KP-7104',
  total_amount: 185.94,
});
const PAID = invoice({ ...INVOICE, status: { payment: 'bezahlt' } });
const IBAN = 'DE89370400440532013000';
const OTHER_IBAN = 'DE02120300000000202051';

const { changePayment, list, update } = vi.mocked(api.invoices);

function setup({ offerSubmission = false, ...over }: Partial<Invoice> & SetupOptions = {}) {
  const callbacks = {
    onSaved: vi.fn(),
    onTransferChanged: vi.fn(),
    onQueued: vi.fn(),
    onClose: vi.fn(),
  };
  render(PaymentDialog, {
    props: { invoice: { ...INVOICE, ...over }, offerSubmission, ...callbacks },
  });
  return { user: userEvent.setup(), ...callbacks };
}
interface SetupOptions {
  offerSubmission?: boolean;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = (name: string) => screen.findByRole('dialog', { name });

beforeEach(() => {
  changePayment.mockReset().mockResolvedValue(PAID);
  list.mockReset().mockResolvedValue([]);
  update.mockReset();
  vi.mocked(api.providers.get).mockReset().mockResolvedValue(provider());
  vi.mocked(api.billingServices.get).mockReset().mockResolvedValue(billingService());
});

describe('PaymentDialog — the day', () => {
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
    const { onSaved } = setup({ offerSubmission: true });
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

describe('PaymentDialog — the transfer', () => {
  const setNavigator = (key: 'share' | 'canShare' | 'clipboard', value: unknown) =>
    Object.defineProperty(navigator, key, { value, configurable: true });
  const canvas = HTMLCanvasElement.prototype;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator('clipboard', { writeText });
    vi.spyOn(canvas, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
    } as unknown as RenderingContext);
    vi.spyOn(canvas, 'toDataURL').mockReturnValue(`data:image/png;base64,${btoa('png')}`);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setNavigator('share', undefined);
    setNavigator('canShare', undefined);
  });

  it('shows the code first and then asks for the day', async () => {
    const { user, onSaved } = setup({ iban: IBAN, payee_name: 'Muster-Abrechnung GmbH' });
    expect(await screen.findByRole('img', { name: 'GiroCode' })).toBeVisible();
    expect(await dialog('Überweisen')).toHaveTextContent(
      /Muster-Abrechnung GmbH.*185,94\s€ · KP-7104.*DE89 3704 0044 0532 0130 00/,
    );
    expect(screen.getByText(/^Erste Überweisung dorthin/)).toBeVisible();

    await user.click(button('Ist überwiesen'));
    expect(await screen.findByText('Wann bezahlt?')).toHaveFocus();
    expect(screen.queryByText('IBAN eingeben')).not.toBeInTheDocument();
    await user.click(button('Speichern'));
    expect(onSaved).toHaveBeenCalledWith(PAID, false);
  });

  it('says when the money has gone there before', async () => {
    list.mockResolvedValue([invoice({ id: 'old', iban: IBAN, status: { payment: 'bezahlt' } })]);
    setup({ iban: IBAN });
    expect(await screen.findByText('Dorthin hast du schon überwiesen.')).toBeVisible();
  });

  it('claims nothing about the account when the other invoices do not load', async () => {
    list.mockRejectedValue(new Error('Server nicht erreichbar'));
    setup({ iban: IBAN });
    expect(await screen.findByText('Vergleiche die IBAN mit der Rechnung.')).toBeVisible();
    expect(screen.queryByText(/Erste Überweisung|schon überwiesen/)).not.toBeInTheDocument();
  });

  it('holds the code back while the IBAN of a known practice is new', async () => {
    list.mockResolvedValue([
      invoice({ id: 'old', iban: OTHER_IBAN, status: { payment: 'bezahlt' } }),
    ]);
    vi.mocked(api.providers.get).mockResolvedValue(provider({ phone: '030 1234' }));
    const { user } = setup({ iban: IBAN });
    expect(await screen.findByText('Die IBAN ist neu')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Bisher ging das Geld an DE02 1203 0000 0000 2020 51\. Frag/,
    );
    expect(await screen.findByRole('link', { name: 'Praxis anrufen, 030 1234' })).toHaveAttribute(
      'href',
      'tel:0301234',
    );
    expect(screen.queryByRole('img', { name: 'GiroCode' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ist überwiesen' })).not.toBeInTheDocument();

    await user.click(button('Stimmt so'));
    expect(screen.getByRole('img', { name: 'GiroCode' })).toBeVisible();
  });

  it.each([
    ['the billing service', '030 5678', 'Abrechnungsstelle anrufen, 030 5678'],
    ['the practice as long as that has no number', null, 'Praxis anrufen, 030 1234'],
  ])('offers to call %s about a new account', async (_who, phone, name) => {
    list.mockResolvedValue([
      invoice({ id: 'old', iban: OTHER_IBAN, status: { payment: 'bezahlt' } }),
    ]);
    vi.mocked(api.providers.get).mockResolvedValue(provider({ phone: '030 1234' }));
    vi.mocked(api.billingServices.get).mockResolvedValue(billingService({ phone }));
    setup({ iban: IBAN, billing_service_id: 'bill-1', payee_name: 'Muster-Abrechnung GmbH' });
    expect(await screen.findByRole('link', { name })).toBeVisible();
  });

  it('copies the data one by one, the IBAN and the amount as a bank takes them', async () => {
    const { user } = setup({ iban: IBAN });
    setNavigator('clipboard', { writeText });
    await user.click(await screen.findByRole('button', { name: 'Daten kopieren' }));
    for (const [name, value] of [
      ['Empfänger', 'Zahnarztpraxis am Markt'],
      ['IBAN', IBAN],
      ['Betrag', '185,94'],
      ['Verwendungszweck', 'KP-7104'],
    ]) {
      await user.click(button(`${name} kopieren`));
      expect(writeText).toHaveBeenLastCalledWith(value);
      expect(await screen.findByText(`${name} kopiert.`)).toBeVisible();
    }
    await user.click(button('GiroCode zeigen'));
    expect(screen.getByRole('img', { name: 'GiroCode' })).toBeVisible();
  });

  it('hands the picture to the bank app where the device can', async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(new Error('AbortError'))
      .mockResolvedValue(undefined);
    setNavigator('share', share);
    setNavigator('canShare', () => true);
    const { user } = setup({ iban: IBAN });
    await user.click(await screen.findByRole('button', { name: 'An Bank-App teilen' }));
    await user.click(button('An Bank-App teilen'));
    expect(share).toHaveBeenCalledTimes(2);
    const [{ files }] = share.mock.lastCall as [{ files: File[] }];
    expect(files[0]).toMatchObject({ name: 'GiroCode.png', type: 'image/png' });
  });

  it('saves the picture', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = vi.fn().mockReturnValue('blob:code');
    URL.revokeObjectURL = vi.fn();
    const { user } = setup({ iban: IBAN });
    await user.click(await screen.findByRole('button', { name: 'Bild sichern' }));
    expect(click).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:code');
    expect(screen.getByText('Bild gesichert. Öffne es in deiner Bank-App.')).toBeVisible();
  });

  it('takes an IBAN read from the stored text and goes on to the code', async () => {
    update.mockImplementation((_id, changes) =>
      Promise.resolve({ ...INVOICE, ...changes } as never),
    );
    const { user, onTransferChanged } = setup({
      ocr_raw: `Kontoinhaber: Muster-Abrechnung GmbH\nIBAN ${IBAN}`,
    });
    await dialog('Wann bezahlt?');
    await waitFor(() => expect(button('IBAN eingeben')).toBeEnabled());
    await user.click(button('IBAN eingeben'));
    expect(await screen.findByText(/^Aus dem Text der Rechnung gelesen/)).toBeVisible();
    await user.click(button('Speichern'));

    expect(update).toHaveBeenCalledWith('inv-1', {
      iban: IBAN,
      payee_name: 'Muster-Abrechnung GmbH',
      payment_reference: null,
    });
    expect(await screen.findByRole('img', { name: 'GiroCode' })).toBeVisible();
    expect(onTransferChanged).toHaveBeenCalledOnce();
  });

  it('keeps asking until the IBAN is right, and can be left again', async () => {
    const { user } = setup();
    await waitFor(() => expect(button('IBAN eingeben')).toBeEnabled());
    await user.click(button('IBAN eingeben'));
    await user.click(button('Speichern'));
    expect(screen.getByText('Bitte die IBAN eingeben.')).toBeVisible();
    await user.type(screen.getByLabelText('IBAN'), 'DE89 3704');
    await user.click(button('Speichern'));
    expect(screen.getByText(/^Diese IBAN stimmt nicht/)).toBeVisible();
    expect(update).not.toHaveBeenCalled();

    await user.click(button('Zurück'));
    expect(await screen.findByLabelText('Zahlungsdatum')).toBeVisible();
  });

  it('shows the code of changed data also when saving has to wait or fails', async () => {
    update.mockRejectedValueOnce(new Error('Serverfehler'));
    const { user, onQueued, onTransferChanged } = setup({ iban: IBAN });
    await user.click(await screen.findByRole('button', { name: 'Überweisungsdaten ändern' }));
    await user.type(screen.getByLabelText('Verwendungszweck'), '99 1234');
    await user.click(button('Speichern'));
    expect(await screen.findByText('Serverfehler')).toBeVisible();

    update.mockRejectedValueOnce(new OfflineQueuedError({} as QueuedWrite));
    await user.click(button('Speichern'));
    expect(await screen.findByText(/185,94\s€ · 99 1234/)).toBeVisible();
    expect(onQueued).toHaveBeenCalledWith(expect.stringMatching(/^Offline/));
    expect(onTransferChanged).not.toHaveBeenCalled();
  });
});

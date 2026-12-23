// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Paying with a GiroCode: from the bank details on the invoice to the payment.
import { invoiceStatus } from '@selbstbehalt/shared/testing';
import { expect, test, type Page } from '@playwright/test';

import { INVOICE_ID, invoiceItem, mockBackend, PHONE, stubScan, uploadInvoice } from './fixtures';

const IBAN = 'DE89370400440532013000';
const OTHER_IBAN = 'DE02120300000000202051';

const open = invoiceItem({
  iban: IBAN,
  payee_name: 'Muster-Abrechnung GmbH',
  payment_due_date: '2099-12-31',
  status: invoiceStatus({ review: 'geprüft' }),
});
const paidTo = (iban: string) =>
  invoiceItem({
    id: '30000000-0000-4000-8000-000000000201',
    iban,
    status: invoiceStatus({ review: 'geprüft', payment: 'bezahlt', paid_on: '2026-02-01' }),
  });
const setup = (page: Page, ...invoices: (typeof open)[]) =>
  mockBackend(page, { populated: true, invoices });

test.use(PHONE);

test('reads the bank details of an invoice and saves them with it', async ({ page }) => {
  let posted: Record<string, unknown> | undefined;
  await mockBackend(page, {
    populated: true,
    onInvoicePost: (body) => {
      posted = body;
      return { ...open, positions: [] };
    },
  });
  await page.goto('/invoices/new');
  await stubScan(
    page,
    [
      'Praxis Dr. med. Mustermann',
      'Rechnungsdatum: 15.03.2026',
      '1  Beratung  2,3  10,72',
      'Rechnungsbetrag: 10,72 EUR',
      'Kontoinhaber: Muster-Abrechnung GmbH',
      'IBAN: DE89 3704 OO44 0532 0130 00',
      'Verwendungszweck: 99 1234',
    ].join('\n'),
  );
  await uploadInvoice(page);
  const section = page.getByRole('region', { name: 'Überweisung' });
  await expect(section).toContainText('Muster-Abrechnung GmbH');
  await expect(section).toContainText('DE89 3704 0044 0532 0130 00');
  await page.getByRole('button', { name: 'Rechnung speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${INVOICE_ID}$`));
  expect(posted).toMatchObject({
    iban: IBAN,
    payee_name: 'Muster-Abrechnung GmbH',
    payment_reference: '99 1234',
  });
});

test('pays from the start page: code, then the day', async ({ page }) => {
  await setup(page, open, paidTo(IBAN));
  await page.goto('/');
  await page.getByRole('button', { name: /^Überweisen: / }).click();
  const dialog = page.getByRole('dialog', { name: 'Überweisen' });
  await expect(dialog.getByRole('img', { name: 'GiroCode' })).toBeVisible();
  await expect(dialog.getByText('Dorthin hast du schon überwiesen.')).toBeVisible();

  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Bild sichern' }).click();
  expect((await download).suggestedFilename()).toBe('GiroCode.png');

  await dialog.getByRole('button', { name: 'Ist überwiesen' }).click();
  let sent: unknown;
  await page.route(`**/api/invoices/${INVOICE_ID}/payment`, (route) => {
    sent = route.request().postDataJSON();
    const status = { ...open.status, payment: 'bezahlt', paid_on: '2026-03-20' };
    return route.fulfill({ json: { ...open, status } });
  });
  const day = page.getByRole('dialog', { name: 'Wann bezahlt?' });
  await day.getByLabel('Zahlungsdatum').fill('2026-03-20');
  await day.getByRole('button', { name: /^(Nur s|S)peichern$/ }).click();
  await expect(day).toBeHidden();
  expect(sent).toEqual({ status: 'bezahlt', paid_on: '2026-03-20' });
});

test('asks about a new account before it shows the code', async ({ page }) => {
  await setup(page, open, paidTo(OTHER_IBAN));
  await page.goto(`/invoices/${INVOICE_ID}`);
  await page.getByRole('button', { name: 'Überweisen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Überweisen' });
  await expect(dialog.getByText('Die IBAN ist neu')).toBeVisible();
  await expect(dialog.getByRole('link', { name: /^Abrechnungsstelle anrufen/ })).toHaveAttribute(
    'href',
    'tel:03023125700',
  );
  await expect(dialog.getByRole('img', { name: 'GiroCode' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Stimmt so' }).click();
  await expect(dialog.getByRole('img', { name: 'GiroCode' })).toBeVisible();
});

test('adds the IBAN when paying', async ({ page }) => {
  const without = { ...open, iban: null, payee_name: null };
  await setup(page, without);
  await page.goto(`/invoices/${INVOICE_ID}`);
  await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'IBAN eingeben' }).click();
  await dialog.getByLabel('IBAN').fill('de89 3704 0044 0532 0130 00');
  await page.route(`**/api/invoices/${INVOICE_ID}`, (route) =>
    route.fulfill({ json: { ...without, iban: IBAN, positions: [] } }),
  );
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByRole('img', { name: 'GiroCode' })).toBeVisible();
  // The page behind has taken it over.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Überweisen' })).toBeVisible();
});

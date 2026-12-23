// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Billing services: found below the practices, reached about a payment, corrected and
// merged.
import { billingService, invoiceStatus, provider } from '@selbstbehalt/shared/testing';
import { expect, test, type Page } from '@playwright/test';

import { BILLING_SERVICE, invoiceItem, mockBackend, NOW, PHONE, PROVIDER } from './fixtures';

const IBAN = 'DE89370400440532013000';
const FORGED_IBAN = 'DE02120300000000202051';
const RING = provider({
  id: '30000000-0000-4000-8000-000000000002',
  name: 'Augenzentrum am Ring',
  created_at: NOW,
});
const NORD = billingService({
  id: '30000000-0000-4000-8000-000000000003',
  name: 'Verrechnungsstelle Nord',
  created_at: NOW,
});

const paid = invoiceStatus({ review: 'geprüft', payment: 'bezahlt', paid_on: '2026-03-20' });
const INVOICES = [
  invoiceItem({ iban: IBAN, status: paid }),
  invoiceItem({
    id: '30000000-0000-4000-8000-000000000101',
    provider_id: RING.id,
    provider_name: RING.name,
    invoice_date: '2025-05-02',
    iban: FORGED_IBAN,
  }),
  invoiceItem({
    id: '30000000-0000-4000-8000-000000000102',
    invoice_date: '2025-04-02',
    payee_name: NORD.name,
    billing_service_id: NORD.id,
  }),
];

const setup = (page: Page) =>
  mockBackend(page, {
    populated: true,
    providers: [PROVIDER, RING],
    billingServices: [{ ...BILLING_SERVICE, invoice_count: 2 }, NORD],
    invoices: INVOICES,
  });

test.use(PHONE);

test('stands below the practices, within the filter', async ({ page }) => {
  await setup(page);
  await page.goto('/invoices?group=provider');
  const rows = page.getByRole('region', { name: 'Abrechnungsstellen' }).getByRole('link');
  await expect(rows).toHaveText([/Muster-Abrechnung GmbH\s+2 Praxen/, /Nord\s+1 Praxis/]);

  await page.getByRole('combobox', { name: 'Rechnungsjahr' }).click();
  await page.getByRole('option', { name: '2026' }).click();
  await expect(rows).toHaveText([/Muster-Abrechnung GmbH\s+1 Praxis/]);
  await rows.click();
  await expect(page.getByRole('heading', { level: 1, name: BILLING_SERVICE.name })).toBeVisible();
});

test('shows how to reach it, where money went and whom it bills for', async ({ page }) => {
  await setup(page);
  await page.goto(`/billing-services/${BILLING_SERVICE.id}`);
  await expect(page.getByText('Abrechnungsstelle · 2 Rechnungen')).toBeVisible();
  await expect(page.getByRole('link', { name: /Telefon/ })).toHaveAttribute(
    'href',
    'tel:03023125700',
  );
  const portal = page.getByRole('link', { name: 'Kundenportal portal.muster-abrechnung.example' });
  await expect(portal).toHaveAttribute('href', 'https://portal.muster-abrechnung.example/');
  await expect(portal).toHaveAttribute('rel', 'noopener noreferrer');

  // The account on the unpaid invoice could be a forged one.
  const accounts = page.getByRole('region', { name: 'Schon überwiesen an' });
  await expect(accounts.getByRole('listitem')).toHaveText([
    /DE89 3704 0044 0532 0130 00\s+zuletzt am 20\.03\.2026/,
  ]);

  const practices = page.getByRole('region', { name: 'Rechnet ab für' }).getByRole('link');
  await expect(practices).toHaveText([new RegExp(PROVIDER.name), new RegExp(RING.name)]);
  await practices.first().click();
  // And back from the practice, which names both it has used.
  await expect(page.getByRole('region', { name: 'Zahlung an' }).getByRole('link')).toHaveText([
    BILLING_SERVICE.name,
    NORD.name,
  ]);
});

test('takes a portal address as it is typed and refuses what is none', async ({ page }) => {
  await setup(page);
  let sent: unknown;
  await page.route(`**/api/billing-services/${NORD.id}`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    sent = route.request().postDataJSON();
    return route.fulfill({ json: NORD });
  });
  await page.goto(`/billing-services/${NORD.id}`);
  await page.getByRole('button', { name: 'Telefon oder Kundenportal eintragen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Abrechnungsstelle ändern' });
  await dialog.getByLabel('Telefon').fill(' 030 999 ');
  await dialog.getByLabel('Kundenportal').fill('kein portal');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Muss eine gültige Internetadresse sein');

  await dialog.getByLabel('Kundenportal').fill('portal.nord.example/login');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual({
    name: NORD.name,
    phone: '030 999',
    portal_url: 'https://portal.nord.example/login',
    notes: null,
  });
});

test('merges one with another', async ({ page }) => {
  await setup(page);
  let sent: unknown;
  await page.route(`**/api/billing-services/${BILLING_SERVICE.id}/merge`, (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: BILLING_SERVICE });
  });
  await page.goto(`/billing-services/${NORD.id}`);
  await page.getByRole('button', { name: 'Abrechnungsstelle ändern' }).click();
  const dialog = page.getByRole('dialog', { name: 'Abrechnungsstelle ändern' });
  await dialog.getByRole('button', { name: BILLING_SERVICE.name }).click();
  await expect(dialog.getByText(/„Muster-Abrechnung GmbH“ gibt es schon/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Zusammenlegen' }).click();
  await expect(page).toHaveURL(new RegExp(`/billing-services/${BILLING_SERVICE.id}$`));
  expect(sent).toEqual({ source_id: NORD.id });
});

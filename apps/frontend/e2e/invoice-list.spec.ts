// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// The invoice list: sections, the whole row being a link, person and year in the URL, the
// search, which survives "open an invoice, go back" without being part of the URL, and the
// column beside an opened invoice.
import { expect, test, type Page } from '@playwright/test';

import { insured, invoiceItem, mockBackend } from './fixtures';

const P_ALICE = '20000000-0000-4000-8000-000000000001';
const P_BOB = '20000000-0000-4000-8000-000000000002';
const INV_A = '20000000-0000-4000-8000-000000000006';

const ALICE = insured({
  id: '20000000-0000-4000-8000-000000000004',
  person_id: P_ALICE,
  person_name: 'Alice Anders',
});
const BOB = insured({
  id: '20000000-0000-4000-8000-000000000005',
  person_id: P_BOB,
  person_name: 'Bob Berg',
});

const INVOICE_A = invoiceItem({
  id: INV_A,
  insured_person_id: ALICE.id,
  provider_name: 'Dr. Arzt',
  provider_type: 'arzt',
  invoice_date: '2026-03-15',
  total_amount: 100,
});
const INVOICE_B = invoiceItem({
  id: '20000000-0000-4000-8000-000000000007',
  insured_person_id: BOB.id,
  provider_name: 'Zahnarzt Weber',
  provider_type: 'zahnarzt',
  invoice_date: '2025-11-02',
  total_amount: 200,
});

test.beforeEach(({ page }) =>
  mockBackend(page, { populated: true, insured: [ALICE, BOB], invoices: [INVOICE_A, INVOICE_B] }),
);

const row = (page: Page, name: RegExp) => page.getByRole('link', { name });

test('lists an invoice as one link to its page', async ({ page }) => {
  await page.goto('/invoices');

  const todo = page.getByRole('region', { name: 'Zu tun' });
  await expect(todo.getByRole('link')).toHaveCount(2);
  // The amount belongs to the link, not only the name.
  await todo.getByText(/100,00/).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${INV_A}$`));
});

test('keeps person and year in the URL, without a history entry per change', async ({ page }) => {
  await page.goto('/settings');
  await page.goto('/invoices');

  await page.getByRole('button', { name: 'Bob Berg' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?person=${P_BOB}$`));
  await expect(row(page, /Zahnarzt Weber/)).toBeVisible();
  await expect(row(page, /Dr\. Arzt/)).toBeHidden();

  await page.getByRole('button', { name: 'Alle Personen' }).click();
  await expect(page).toHaveURL(/\/invoices$/);
  await page.getByRole('combobox', { name: 'Rechnungsjahr' }).click();
  await page.getByRole('option', { name: '2026' }).click();
  await expect(page).toHaveURL(/\?year=2026$/);
  await expect(row(page, /Dr\. Arzt/)).toBeVisible();
  await expect(row(page, /Zahnarzt Weber/)).toBeHidden();

  // The address alone brings the same view back.
  await page.reload();
  await expect(row(page, /Dr\. Arzt/)).toBeVisible();
  await expect(row(page, /Zahnarzt Weber/)).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
});

test('keeps the search on the way back from an invoice, but out of the URL', async ({ page }) => {
  await page.goto('/invoices');

  await page.getByRole('button', { name: 'Suchen' }).click();
  await page.getByLabel('Rechnungen durchsuchen').fill('arzt');
  // „Arzt" is a kind of practice, so the search finds both.
  await expect(page.getByRole('region').getByRole('link')).toHaveCount(2);
  await page.getByLabel('Rechnungen durchsuchen').fill('dr. arzt');
  await expect(row(page, /Zahnarzt Weber/)).toBeHidden();
  await expect(page).toHaveURL(/\/invoices$/);

  await row(page, /Dr\. Arzt/).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${INV_A}$`));
  await page.goBack();
  await expect(page.getByLabel('Rechnungen durchsuchen')).toHaveValue('dr. arzt');
  await expect(row(page, /Zahnarzt Weber/)).toBeHidden();

  await page.getByRole('button', { name: 'Suche schließen' }).click();
  await expect(row(page, /Zahnarzt Weber/)).toBeVisible();
});

test('stays beside an opened invoice, filter included', async ({ page }) => {
  await page.goto(`/invoices?person=${P_ALICE}`);
  await row(page, /Dr\. Arzt/).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${INV_A}\\?person=${P_ALICE}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Dr. Arzt' })).toBeVisible();

  const list = page.getByRole('region', { name: 'Rechnungen', exact: true });
  await expect(list.getByRole('link', { name: /Dr\. Arzt/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(list.getByRole('link', { name: /Zahnarzt Weber/ })).toBeHidden();

  // Changing the filter keeps the invoice open, choosing another one opens that.
  await list.getByRole('button', { name: 'Alle Personen' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${INV_A}$`));
  await list.getByRole('link', { name: /Zahnarzt Weber/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Zahnarzt Weber' })).toBeVisible();
});

test('gives an opened invoice the whole screen on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const listed: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/invoices?include=positions')) listed.push(request.url());
  });
  await page.goto(`/invoices/${INV_A}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Dr. Arzt' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Rechnungen', exact: true })).toBeHidden();
  // Not loaded either, as long as nobody sees it.
  expect(listed).toHaveLength(0);

  await page.getByRole('main').getByRole('link', { name: 'Rechnungen' }).click();
  await expect(row(page, /Zahnarzt Weber/)).toBeVisible();
});

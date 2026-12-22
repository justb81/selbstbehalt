// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// The invoice list: sections, the whole row being a link, person and year in the URL, and
// the search, which survives "open an invoice, go back" without being part of the URL.
import { expect, test, type Page } from '@playwright/test';

const NOW = '2026-01-01T00:00:00.000Z';

const P_ALICE = '20000000-0000-4000-8000-000000000001';
const P_BOB = '20000000-0000-4000-8000-000000000002';
const CONTRACT_ID = '20000000-0000-4000-8000-000000000003';
const IP_A = '20000000-0000-4000-8000-000000000004';
const IP_B = '20000000-0000-4000-8000-000000000005';
const INV_A = '20000000-0000-4000-8000-000000000006';
const INV_B = '20000000-0000-4000-8000-000000000007';

function insured(id: string, personId: string, personName: string) {
  return {
    id,
    contract_id: CONTRACT_ID,
    person_id: personId,
    person_name: personName,
    kvnr: null,
    tariff_name: null,
    monthly_premium: 450,
    self_retention: 0,
    bre_structure: null,
    included_benefits: null,
    start_date: null,
    end_date: null,
    notes: null,
    created_at: NOW,
  };
}

function invoiceItem(over: {
  id: string;
  insured_person_id: string;
  provider_name: string;
  provider_type: string;
  invoice_date: string;
  total_amount: number;
}) {
  return {
    payment_due_date: '2099-01-01',
    invoice_number: 'R-001',
    status: {
      review: 'neu',
      clarification: 'keine_rückfrage',
      payment: 'offen',
      submission: 'nicht_eingereicht',
      asked_on: null,
      paid_on: null,
    },
    file_path: null,
    ocr_raw: null,
    notes: null,
    eligible_amount: null,
    self_paid_amount: 0,
    created_at: NOW,
    positions: [],
    ...over,
  };
}

const INVOICE_A = invoiceItem({
  id: INV_A,
  insured_person_id: IP_A,
  provider_name: 'Dr. Arzt',
  provider_type: 'arzt',
  invoice_date: '2026-03-15',
  total_amount: 100,
});
const INVOICE_B = invoiceItem({
  id: INV_B,
  insured_person_id: IP_B,
  provider_name: 'Zahnarzt Weber',
  provider_type: 'zahnarzt',
  invoice_date: '2025-11-02',
  total_amount: 200,
});

async function mock(page: Page): Promise<void> {
  await page.route('**/api/insured', (r) =>
    r.fulfill({ json: [insured(IP_A, P_ALICE, 'Alice Anders'), insured(IP_B, P_BOB, 'Bob Berg')] }),
  );
  await page.route('**/api/invoices*', (route) =>
    new URL(route.request().url()).pathname === '/api/invoices'
      ? route.fulfill({ json: [INVOICE_A, INVOICE_B] })
      : route.fallback(),
  );
  // Detail fetch after a click on a row — enough to keep the detail page happy.
  await page.route('**/api/invoices/*', (r) => r.fulfill({ json: INVOICE_A }));
}

const row = (page: Page, name: RegExp) => page.getByRole('link', { name });

test('lists an invoice as one link to its page', async ({ page }) => {
  await mock(page);
  await page.goto('/invoices');

  const todo = page.getByRole('region', { name: 'Zu tun' });
  await expect(todo.getByRole('link')).toHaveCount(2);
  // The amount belongs to the link, not only the name.
  await todo.getByText(/100,00/).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${INV_A}$`));
});

test('keeps person and year in the URL, without a history entry per change', async ({ page }) => {
  await mock(page);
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
  await mock(page);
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

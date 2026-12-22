// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Verifies the shared InvoiceList on the Rechnungsarchiv: Person tabs, the
// provider-type column, and the whole row being a link to the detail.
import { expect, test } from '@playwright/test';

import { insured, invoiceItem, mockBackend, PERSON } from './fixtures';

const INV_A = '20000000-0000-4000-8000-000000000006';
const INV_B = '20000000-0000-4000-8000-000000000007';

const ALICE = {
  ...PERSON,
  id: '20000000-0000-4000-8000-000000000001',
  name: 'Alice Anders',
};
const BOB = { ...PERSON, id: '20000000-0000-4000-8000-000000000002', name: 'Bob Berg' };

const IP_A = insured({
  id: '20000000-0000-4000-8000-000000000004',
  person_id: ALICE.id,
  person_name: ALICE.name,
});
const IP_B = insured({
  id: '20000000-0000-4000-8000-000000000005',
  person_id: BOB.id,
  person_name: BOB.name,
});

const INVOICE_A = invoiceItem({
  id: INV_A,
  insured_person_id: IP_A.id,
  provider_name: 'Dr. Arzt',
  provider_type: 'arzt',
  total_amount: 100,
});
const INVOICE_B = invoiceItem({
  id: INV_B,
  insured_person_id: IP_B.id,
  provider_name: 'Zahnarzt Weber',
  provider_type: 'zahnarzt',
  total_amount: 200,
});

test('Person tabs, provider-type column and whole-row link', async ({ page }) => {
  await mockBackend(page, {
    populated: true,
    persons: [ALICE, BOB],
    insured: [IP_A, IP_B],
    invoices: [INVOICE_A, INVOICE_B],
  });
  await page.goto('/invoices');

  await expect(page.getByRole('heading', { level: 1, name: 'Rechnungen' })).toBeVisible();

  // Both invoices show, with their provider-type badges.
  await expect(page.getByRole('link', { name: 'Dr. Arzt' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Zahnarzt Weber' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Arzt', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Zahnarzt', exact: true })).toBeVisible();

  // Person tabs render and filter the list.
  await expect(page.getByRole('tab', { name: 'Alle' })).toBeVisible();
  await page.getByRole('tab', { name: 'Bob Berg' }).click();
  await expect(page.getByRole('link', { name: 'Dr. Arzt' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Zahnarzt Weber' })).toBeVisible();

  await page.getByRole('tab', { name: 'Alle' }).click();
  await expect(page.getByRole('link', { name: 'Dr. Arzt' })).toBeVisible();

  // The whole row is clickable: clicking the amount cell (not the link text)
  // lands on the invoice detail. `force` bypasses the actionability guard that
  // (correctly) reports the stretched-link overlay intercepting the cell — the
  // trusted click still hits that overlay and navigates.
  await page.getByRole('cell', { name: /100,00/ }).click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/invoices/${INV_A}$`));
});

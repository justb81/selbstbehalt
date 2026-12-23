// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { invoice } from '@selbstbehalt/shared/testing';
import { expect, test } from '@playwright/test';

import {
  headerOf,
  INSURED,
  INSURED_ID,
  insured,
  mockBackend,
  NOW,
  PROVIDER_ID,
  stubScan,
  uploadInvoice,
} from './fixtures';

const OCR_TEXT = [
  'Praxis Dr. med. Mustermann',
  'Alice Anders',
  'Patient: Max Mustermann',
  'Rechnungsdatum: 15.03.2026',
  'Rechnungs-Nr: R-2026-001',
  '250  Blutentnahme         2,3    5,36',
  '75   Krankheitsbericht    3,5   26,53',
].join('\n');

const CREATED_ID = '44444444-4444-4444-8444-444444444444';

test('scan → parse → save files a metadata-only invoice', async ({ page }) => {
  let posted: Record<string, unknown> = {};
  // No earlier invoices: the history a cross-invoice tariff cap is measured
  // against (issue #370) is empty.
  await mockBackend(page, {
    populated: true,
    // Two persons, the addressee first: the patient has to be recognised.
    insured: [
      insured({
        id: '20000000-0000-4000-8000-000000000004',
        person_id: '20000000-0000-4000-8000-000000000001',
        person_name: 'Alice Anders',
      }),
      INSURED,
    ],
    invoices: [],
    onInvoicePost: (body) => {
      posted = body;
      return {
        ...invoice({
          id: CREATED_ID,
          insured_person_id: body.insured_person_id as string,
          invoice_date: body.invoice_date as string,
          provider_id: PROVIDER_ID,
          provider_name: body.provider_name as string,
          total_amount: body.total_amount as number,
          created_at: NOW,
        }),
        positions: [],
      };
    },
  });

  await page.goto('/invoices/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Rechnung erfassen' })).toBeVisible();

  // Only the capture is there at first: nothing to fill in, nothing to save.
  await expect(page.getByRole('button', { name: 'Rechnung speichern' })).toHaveCount(0);
  await stubScan(page, OCR_TEXT);
  await uploadInvoice(page);

  // Review screen: parsed header + the §5-flagged position are shown.
  await expect(headerOf(page)).toContainText('Praxis Dr. med. Mustermann');
  await expect(
    page.getByText(/^Arzt · Rechnung vom 15\.03\.2026 .* Nr\. R-2026-001$/),
  ).toBeVisible();
  await expect(page.getByText(/Steigerungsfaktor/)).toBeVisible();

  // The patient named on the invoice is preselected, not the addressee.
  await expect(page.getByLabel('Versicherte Person')).toHaveText('Max Mustermann · AOK');
  await expect(page.getByText('Auf der Rechnung erkannt')).toBeVisible();
  await page.getByRole('button', { name: 'Rechnung speichern' }).click();

  // Lands on the invoice page; the mock does not serve it, so it keeps its generic heading.
  await expect(page).toHaveURL(new RegExp(`/invoices/${CREATED_ID}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Rechnung' })).toBeVisible();

  // Privacy: only metadata is sent — no image, no raw file (§8.1). OCR text is
  // saved by default so the user can re-parse later; it can be opted out in the UI.
  expect(posted.insured_person_id).toBe(INSURED_ID);
  expect(posted.provider_name).toBe('Praxis Dr. med. Mustermann');
  expect(posted.total_amount).toBeCloseTo(31.89);
  expect(posted.ocr_raw).toBe(OCR_TEXT);
  expect(posted).not.toHaveProperty('file_path');
  expect(Array.isArray(posted.positions)).toBe(true);
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { invoice } from '@selbstbehalt/shared/testing';
import { expect, test } from '@playwright/test';

import { INSURED, INSURED_ID, insured, mockBackend, NOW } from './fixtures';

// A 1×1 PNG — enough for the real capture/preprocess path to decode a frame; the
// OCR step itself is stubbed (see below), so the recognised text is fixed.
const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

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

  // The OCR scanner section is always visible inside the form (no toggle).
  // Drive the scan from fixture text via the dev-only hook: it bypasses the
  // headless-incompatible image codec and the model-downloading OCR binding,
  // while the upload UI, parsing, and save all run for real.
  await page.waitForFunction(
    () =>
      typeof (window as unknown as { __selbstbehaltStubScan?: unknown }).__selbstbehaltStubScan ===
      'function',
  );
  await page.evaluate(
    (text) =>
      (window as unknown as { __selbstbehaltStubScan: (t: string) => void }).__selbstbehaltStubScan(
        text,
      ),
    OCR_TEXT,
  );

  // Upload a fixture image; the flow preprocesses, OCRs and parses it.
  await page.setInputFiles('input[type="file"]', {
    name: 'rechnung.png',
    mimeType: 'image/png',
    buffer: PNG_1x1,
  });

  // Review screen: parsed header + the §5-flagged position are shown.
  await expect(page.getByLabel('Leistungserbringer')).toHaveValue('Praxis Dr. med. Mustermann');
  await expect(page.getByLabel('Rechnungsdatum')).toHaveValue('2026-03-15');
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

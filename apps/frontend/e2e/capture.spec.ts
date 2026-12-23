// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Which way an invoice gets into the app, by device (docs/architecture.md §6.1): the
// camera that opens by itself, the phone's own camera app, or the choice on a computer.
import { expect, test, type Page } from '@playwright/test';

import {
  headerOf,
  mockBackend,
  mockCamera,
  PHONE,
  pointCameraAt,
  stubScan,
  uploadInvoice,
} from './fixtures';

const OCR_TEXT = [
  'Praxis Dr. med. Mustermann',
  'Patient: Max Mustermann',
  'Rechnungsdatum: 15.03.2026',
  '250  Blutentnahme         2,3    5,36',
].join('\n');

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function expectReview(page: Page): Promise<void> {
  // Every page reads the same stubbed text, so two pages make two positions.
  await expect(
    page.getByRole('heading', { name: /^(Die Position passt|2 Positionen passen)$/ }),
  ).toBeFocused();
  await expect(headerOf(page)).toContainText('Praxis Dr. med. Mustermann');
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('on a phone', () => {
  test.use(PHONE);

  test('the camera is open at once, and only the bad page is taken again', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await mockCamera(page);
    await page.goto('/invoices/new');
    await stubScan(page, OCR_TEXT);

    await pointCameraAt(page, 'readable');
    await button(page, 'Seite aufnehmen').click();
    await pointCameraAt(page, 'washed-out');
    await button(page, 'Weitere Seite aufnehmen').click();
    await expect(button(page, '2 Seiten ansehen')).toBeVisible();
    await button(page, 'Fertig').click();

    await expect(page.getByRole('heading', { name: 'Seite 2 ist zu blass' })).toBeVisible();
    await expect(page.getByText('Die anderen Seiten bleiben erhalten.')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await button(page, 'Seite 2 neu aufnehmen').click();
    await pointCameraAt(page, 'readable');
    await button(page, 'Seite 2 neu aufnehmen').click();

    // Nothing left to ask, so it reads on by itself.
    await expectReview(page);
    await button(page, 'Gescannte Vorlage, 2 Seiten').click();
    await expect(page.getByText('Seite 1 von 2')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('the camera leads on by hand, and closing it leaves the screen', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await mockCamera(page);
    await page.goto('/invoices/new');

    await button(page, 'Von Hand').click();
    await expect(page.getByLabel('Leistungserbringer')).toBeVisible();

    // Coming from the form, closing leads back to it.
    await button(page, 'Rechnung aufnehmen').click();
    await button(page, 'Schließen').click();
    await expect(page.getByLabel('Leistungserbringer')).toBeVisible();

    await page.goto('/invoices/new');
    await page.getByRole('link', { name: 'Schließen' }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('a position that stands out is compared with the photo and corrected', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await mockCamera(page, { ios: true });
    await page.goto('/invoices/new');
    await stubScan(page, `${OCR_TEXT}\n651  EKG  2,3  43,92\nRechnungsbetrag: 39,28 EUR`);
    await uploadInvoice(page);

    await expect(page.getByRole('heading', { name: '1 von 2 Positionen fällt auf' })).toBeFocused();
    await expect(
      page.getByText('Du kannst auch so speichern und danach die Praxis fragen.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Position 1 ändern$/ })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await button(page, 'Im Foto zeigen').click();
    await expect(page.getByRole('img', { name: /Vorschau der/ })).toBeInViewport();

    // The dialog leaves the page behind it where it was.
    await button(page, 'Position 2 ändern').click();
    const dialog = page.getByRole('dialog', { name: 'Position ändern' });
    await expect(dialog).toContainText('Gelesen: 651 EKG 2,3 43,92');
    await expectNoHorizontalOverflow(page);
    await dialog.getByLabel('Betrag (€)').fill('33.92');
    await dialog.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(page.getByRole('heading', { name: '2 Positionen passen' })).toBeVisible();
    await expect(page.getByText('Die Summe stimmt mit dem Rechnungsbetrag überein.')).toBeVisible();
  });

  test('a hardly readable invoice is taken again or entered by hand', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await mockCamera(page, { ios: true });
    await page.goto('/invoices/new');
    await stubScan(page, 'Praxis Dr. med. Mustermann');
    await uploadInvoice(page);

    await expect(page.getByRole('heading', { name: 'Die Rechnung ist kaum lesbar' })).toBeFocused();
    await expect(button(page, 'Rechnung fotografieren')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await button(page, 'Von Hand eintragen').click();
    await expect(page.getByLabel('Leistungserbringer')).toHaveValue('Praxis Dr. med. Mustermann');
    await expect(page.getByText('Nicht erkannt: Rechnungsdatum, Rechnungsbetrag.')).toBeVisible();
  });

  test('on an iPhone the photo comes from the camera app', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await mockCamera(page, { ios: true });
    await page.goto('/invoices/new');
    await stubScan(page, OCR_TEXT);
    await expect(page.getByLabel('Kameravorschau')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    const takePhoto = async (name: string) => {
      const dialog = page.waitForEvent('filechooser');
      await button(page, name).click();
      await (
        await dialog
      ).setFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') });
    };
    await takePhoto('Rechnung fotografieren');
    await expect(page.getByRole('heading', { name: '1 Seite aufgenommen' })).toBeVisible();
    await takePhoto('Weitere Seite');
    await expect(page.getByRole('heading', { name: '2 Seiten aufgenommen' })).toBeVisible();
    await button(page, 'Fertig').click();

    await expectReview(page);
  });
});

test('on a computer the camera waits for a click', async ({ page }) => {
  await mockBackend(page, { populated: true });
  await mockCamera(page);
  await page.goto('/invoices/new');
  await stubScan(page, OCR_TEXT);

  await expect(page.getByText('Rechnung hierher ziehen oder auswählen')).toBeVisible();
  await expect(page.getByLabel('Kameravorschau')).toHaveCount(0);
  await uploadInvoice(page);
  await expectReview(page);
});

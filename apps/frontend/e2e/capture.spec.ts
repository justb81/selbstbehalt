// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Which way an invoice gets into the app, by device (docs/architecture.md §6.1): the
// camera that opens by itself, the phone's own camera app, or the choice on a computer.
import { expect, test, type Page } from '@playwright/test';

import { mockBackend, mockCamera, PHONE, pointCameraAt, stubScan, uploadInvoice } from './fixtures';

const OCR_TEXT = [
  'Praxis Dr. med. Mustermann',
  'Patient: Max Mustermann',
  'Rechnungsdatum: 15.03.2026',
  '250  Blutentnahme         2,3    5,36',
].join('\n');

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function expectReview(page: Page): Promise<void> {
  await expect(page.getByText('Aus Scan übernommen')).toBeFocused();
  await expect(page.getByLabel('Leistungserbringer')).toHaveValue('Praxis Dr. med. Mustermann');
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

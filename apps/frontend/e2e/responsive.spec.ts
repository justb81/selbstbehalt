// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Responsive checks on common small Android/mobile viewports (issue #29): no
// page-level horizontal overflow, and the mobile bottom nav's overflow sheet
// stays reachable at the narrowest supported width.
import { invoiceStatus } from '@selbstbehalt/shared/testing';
import { expect, test } from '@playwright/test';

import {
  BILLING_SERVICE,
  BILLING_SERVICE_ID,
  CARE_COMPONENT,
  COMPONENT_PATH,
  CONTRACT_ID,
  HEALTH_COMPONENT,
  INSURED,
  PERSON,
  PERSON_ID,
  INVOICE_ID,
  invoiceItem,
  mockBackend,
  PROVIDER,
  PROVIDER_ID,
  unfoldBenefitArea,
} from './fixtures';

const VIEWPORTS = [
  { name: '360×800 (small Android)', width: 360, height: 800 },
  { name: '390×844 (mid-range Android/iPhone-equivalent)', width: 390, height: 844 },
];

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth - doc.clientWidth;
  });
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

for (const viewport of VIEWPORTS) {
  test.describe(`viewport ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('start page has no horizontal overflow and thumb-sized actions', async ({ page }) => {
      await mockBackend(page, {
        populated: true,
        invoiceStatus: { review: 'geprüft', clarification: 'geklärt' },
      });
      await page.goto('/');
      const pay = page.getByRole('button', { name: /^Ist bezahlt: / });
      await expect(pay).toBeVisible();
      expect((await pay.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);

      await pay.click();
      await expect(page.getByRole('dialog', { name: 'Wann bezahlt?' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test('the transfer fits the screen, also with long names', async ({ page }) => {
      const open = invoiceItem({
        iban: 'MT84MALT011000012345MTLCAST001S',
        payee_name: 'PrivatärztlicheVerrechnungsstelleMusterlandBeispielhausenGmbH&CoKG',
        payment_reference: '4711'.repeat(35),
        status: invoiceStatus({ review: 'geprüft' }),
      });
      await mockBackend(page, { populated: true, invoices: [open] });
      await page.goto('/');
      await page.getByRole('button', { name: /^Überweisen: / }).click();
      const dialog = page.getByRole('dialog', { name: 'Überweisen' });
      const overflowsDialog = () =>
        dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
      await expect(dialog.getByRole('img', { name: 'GiroCode' })).toBeInViewport({ ratio: 1 });
      expect(await overflowsDialog()).toBeLessThanOrEqual(1);
      await dialog.getByRole('button', { name: 'Daten kopieren' }).click();
      expect(await overflowsDialog()).toBeLessThanOrEqual(1);
      await expectNoHorizontalOverflow(page);
    });

    test('invoices list has no horizontal overflow and stays usable', async ({ page }) => {
      await mockBackend(page, { populated: true });
      await page.goto('/invoices');
      const row = page.getByRole('link', { name: /Praxis Dr\. med\. Mustermann/ });
      await expect(row).toBeVisible();
      await expectNoHorizontalOverflow(page);
      // Nothing is cut off inside the list either: the amount ends within the screen.
      const amount = (await row.getByText(/€/).boundingBox())!;
      expect(amount.x + amount.width).toBeLessThanOrEqual(viewport.width);

      // Bottom nav and its center capture FAB remain visible and reachable.
      const bottomNav = page.getByRole('navigation', { name: 'Mobile Navigation' });
      await expect(bottomNav.getByRole('link', { name: 'Rechnung erfassen' })).toBeVisible();
    });

    test('the practices and the page of one have no horizontal overflow', async ({ page }) => {
      const name = 'Gemeinschaftspraxis Dr. med. Annegret Beispielhuber-Mustermann und Kollegen';
      const long = {
        ...PROVIDER,
        name,
        phone: '030 / 23125-410',
        email: 'abrechnung.und.verwaltung@gemeinschaftspraxis-beispielhuber.example',
        aliases: ['GemeinschaftspraxisDrmedAnnegretBeispielhuberMustermannundKollegen'],
      };
      await mockBackend(page, { populated: true, providers: [long] });
      await page.goto('/invoices?group=provider');
      await expect(page.getByRole('link', { name })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.goto(`/providers/${PROVIDER_ID}`);
      await expect(page.getByRole('region', { name: 'Zu tun' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.getByRole('button', { name: 'Praxis ändern' }).click();
      const dialog = (await page.getByRole('dialog').boundingBox())!;
      expect(dialog.x).toBeGreaterThanOrEqual(0);
      expect(dialog.x + dialog.width).toBeLessThanOrEqual(viewport.width);
      await expectNoHorizontalOverflow(page);
    });

    test('a billing service with long names has no horizontal overflow', async ({ page }) => {
      const long = {
        ...BILLING_SERVICE,
        name: 'PrivatärztlicheVerrechnungsstelleMusterlandBeispielhausenGmbH&CoKG',
        portal_url: 'https://kundenportal.verrechnungsstelle-musterland.example/anmeldung/start',
      };
      const other = {
        ...long,
        id: '30000000-0000-4000-8000-000000000001',
        name: long.name.replace('Musterland', 'Beispielland'),
      };
      const paid = invoiceItem({
        iban: 'MT84MALT011000012345MTLCAST001S',
        payee_name: long.name,
        status: invoiceStatus({ review: 'geprüft', payment: 'bezahlt', paid_on: '2026-03-20' }),
      });
      await mockBackend(page, {
        populated: true,
        billingServices: [long, other],
        invoices: [paid],
      });
      await page.goto('/invoices?group=provider');
      await expect(page.getByRole('link', { name: long.name })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.goto(`/billing-services/${BILLING_SERVICE_ID}`);
      await expect(page.getByRole('region', { name: 'Schon überwiesen an' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.getByRole('button', { name: 'Abrechnungsstelle ändern' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: other.name })).toBeVisible();
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(
        await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(1);
    });

    test('invoice detail and its forms have no horizontal overflow', async ({ page }) => {
      await mockBackend(page, { populated: true });
      await page.goto(`/invoices/${INVOICE_ID}`);
      // Open while the invoice still has to be checked.
      await expect(page.getByText('Untersuchung')).toBeVisible();
      await expectNoHorizontalOverflow(page);

      // The question to the practice is mostly written on the phone.
      await page.getByRole('button', { name: 'Praxis fragen' }).click();
      await expect(page.getByLabel('Text für die Praxis')).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await mockBackend(page, {
        populated: true,
        invoiceStatus: { review: 'geprüft', submission: 'eingereicht' },
      });
      await page.goto(`/invoices/${INVOICE_ID}/submit`);
      await expect(page.getByLabel('Eingereicht am')).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.goto(`/invoices/${INVOICE_ID}/refund`);
      await page.getByRole('button', { name: 'Je Position eintragen' }).click();
      await expectNoHorizontalOverflow(page);
    });

    test('a Leistungsbereich fits the screen with every rule switched on', async ({ page }) => {
      await mockBackend(page, { populated: true });
      await page.goto(`${COMPONENT_PATH}/benefits/kieferorthopaedie`);
      await unfoldBenefitArea(page);
      await expectNoHorizontalOverflow(page);
    });

    test('the pages of the family fit the screen', async ({ page }) => {
      const name = 'Maximiliane-Alexandra Mustermann-Beispielhausen';
      await mockBackend(page, {
        populated: true,
        persons: [{ ...PERSON, name }],
        insured: [
          {
            ...INSURED,
            person_name: name,
            components: [
              { ...HEALTH_COMPONENT, tariff_name: 'GesundheitskomfortPlusErgänzungstarif600' },
              CARE_COMPONENT,
            ],
          },
        ],
      });
      for (const [path, ready] of [
        ['/family', 'Familie'],
        [`/family/persons/${PERSON_ID}`, name],
        [`/family/persons/${PERSON_ID}/bre/${INSURED.id}`, 'Rückerstattung'],
        [COMPONENT_PATH, 'Beitrag im Monat'],
        [`/family/contracts/${CONTRACT_ID}`, 'Versichert'],
        [`/family/contracts/${CONTRACT_ID}/premiums`, 'Neue Beiträge'],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading', { name: ready })).toBeVisible();
        await expectNoHorizontalOverflow(page);
      }

      // Taking someone in: the same long names on every step.
      await page.goto('/family/new?contract=new');
      await page.getByRole('button', { name: /^Jemand Neues/ }).click();
      await page.getByLabel('Name').fill(`${name}-Zweitname`);
      await expectNoHorizontalOverflow(page);
      await page.goto('/family/new');
      await page.getByLabel('Name').fill(`${name}-Zweitname`);
      await page.getByRole('button', { name: 'Weiter' }).click();
      await page.getByRole('button', { name: /^Neuer Vertrag/ }).click();
      await expectNoHorizontalOverflow(page);
      await page.getByRole('button', { name: / Wie / }).click();
      await page.getByRole('button', { name: 'Weiter' }).click();
      await page.getByRole('button', { name: '+ Krankenhaus' }).click();
      await expectNoHorizontalOverflow(page);
    });

    test('the header leads to the settings', async ({ page }) => {
      await mockBackend(page, { populated: true });
      await page.goto('/family');
      await page.getByRole('link', { name: 'Einstellungen' }).click();
      await expect(page).toHaveURL(/\/settings$/);
      await expectNoHorizontalOverflow(page);
    });
  });
}

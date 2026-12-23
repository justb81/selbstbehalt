// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Responsive checks on common small Android/mobile viewports (issue #29): no
// page-level horizontal overflow, and the mobile bottom nav's overflow sheet
// stays reachable at the narrowest supported width.
import { invoiceStatus } from '@selbstbehalt/shared/testing';
import { expect, test } from '@playwright/test';

import {
  addFullBenefitArea,
  BILLING_SERVICE,
  BILLING_SERVICE_ID,
  CARE_COMPONENT,
  COMPONENT_PATH,
  CONTRACT_ID,
  HEALTH_COMPONENT,
  INSURED,
  INVOICE_ID,
  invoiceItem,
  mockBackend,
  openInsuredForm,
  PROVIDER,
  PROVIDER_ID,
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

    // The repeaters are real tables (issue #465), so a narrow viewport scrolls them inside
    // their own container instead of dragging the whole page sideways.
    test('the repeaters of the forms scroll in their own container', async ({ page }) => {
      const expectOwnContainers = async (count: number) => {
        await expectNoHorizontalOverflow(page);
        const containers = page.locator('[data-slot="table-container"]');
        await expect(containers).toHaveCount(count);
        for (const container of await containers.all()) {
          await expect(container).toHaveCSS('overflow-x', 'auto');
        }
      };
      await mockBackend(page, { populated: true });
      await page.goto(`/contracts/${CONTRACT_ID}`);
      await openInsuredForm(page);
      await expectOwnContainers(1);

      await page.goto(`${COMPONENT_PATH}/benefits`);
      await addFullBenefitArea(page);
      await expectOwnContainers(3);
    });

    test('tariff components and new premiums fit the screen', async ({ page }) => {
      await mockBackend(page, {
        populated: true,
        insured: [
          {
            ...INSURED,
            person_name: 'Maximiliane-Alexandra Mustermann-Beispielhausen',
            components: [
              { ...HEALTH_COMPONENT, tariff_name: 'GesundheitskomfortPlusErgänzungstarif600' },
              CARE_COMPONENT,
            ],
          },
        ],
      });
      for (const [path, ready] of [
        [`/insured/${INSURED.id}`, 'Bausteine'],
        [COMPONENT_PATH, 'Beitrag im Monat'],
        [`/contracts/${CONTRACT_ID}/premiums`, 'Neue Beiträge'],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading', { name: ready })).toBeVisible();
        await expectNoHorizontalOverflow(page);
      }
    });

    test('bottom nav "Mehr" sheet reaches all overflow items without horizontal scroll', async ({
      page,
    }) => {
      await mockBackend(page, { populated: true });
      await page.goto('/insured');
      await expectNoHorizontalOverflow(page);

      await page.getByRole('button', { name: 'Mehr' }).click();
      await expect(page.getByRole('link', { name: 'Einstellungen' })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.getByRole('link', { name: 'Einstellungen' }).click();
      await expect(page).toHaveURL(/\/settings$/);
      await expectNoHorizontalOverflow(page);
    });
  });
}

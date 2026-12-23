// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Practices: the invoices summed up per practice, the page of one, and what the capture
// makes of a name it has read before.
import { invoice, provider } from '@selbstbehalt/shared/testing';
import { expect, test, type Page } from '@playwright/test';

import {
  headerOf,
  INVOICE_ID,
  invoiceItem,
  mockBackend,
  NOW,
  PHONE,
  PROVIDER,
  stubScan,
  uploadInvoice,
} from './fixtures';

const PARK = provider({
  id: '30000000-0000-4000-8000-000000000001',
  name: 'Klinik am Park',
  provider_type: 'krankenhaus',
  invoice_count: 2,
  created_at: NOW,
});
const RING = provider({
  id: '30000000-0000-4000-8000-000000000002',
  name: 'Augenzentrum am Ring',
  phone: '030 / 23125-410',
  email: 'info@augenzentrum.example',
  aliases: ['Augenzentrurn'],
  created_at: NOW,
});

const billed = (n: number, from: typeof PARK, invoice_date: string, total_amount: number) =>
  invoiceItem({
    id: `30000000-0000-4000-8000-00000000010${n}`,
    provider_id: from.id,
    provider_name: from.name,
    invoice_date,
    total_amount,
  });
const INVOICES = [
  billed(1, PARK, '2026-03-15', 2000),
  billed(2, PARK, '2025-12-01', 140),
  billed(3, RING, '2026-05-02', 107.4),
];

const setup = (page: Page) =>
  mockBackend(page, {
    populated: true,
    providers: [PARK, RING],
    billingServices: [],
    invoices: INVOICES,
  });

test('sums the invoices up per practice, within the filter', async ({ page }) => {
  await setup(page);
  await page.goto('/invoices');
  await page.getByRole('button', { name: 'Nach Praxis' }).click();
  await expect(page).toHaveURL(/\/invoices\?group=provider$/);

  const rows = page.getByRole('main').getByRole('listitem').getByRole('link');
  await expect(rows).toHaveText([
    /Augenzentrum am Ring\s+Arzt · 02\.05\.2026\s+107,40/,
    /Klinik am Park\s+Krankenhaus · 2 Rechnungen\s+2\.140,00/,
  ]);

  await page.getByRole('combobox', { name: 'Rechnungsjahr' }).click();
  await page.getByRole('option', { name: '2025' }).click();
  await expect(rows).toHaveText([/Klinik am Park\s+Krankenhaus · 01\.12\.2025\s+140,00/]);

  await rows.first().click();
  await expect(page).toHaveURL(new RegExp(`/providers/${PARK.id}$`));
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Nach Praxis' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test.describe('on a phone', () => {
  test.use(PHONE);

  test('shows how to reach a practice and only its invoices', async ({ page }) => {
    await setup(page);
    await page.goto(`/providers/${RING.id}`);
    await expect(page.getByRole('heading', { level: 1, name: RING.name })).toBeVisible();
    await expect(page.getByText('Arzt · 1 Rechnung · 107,40')).toBeVisible();
    await expect(page.getByRole('link', { name: /Telefon/ })).toHaveAttribute(
      'href',
      'tel:03023125410',
    );
    await expect(page.getByRole('link', { name: /E-Mail/ })).toHaveAttribute(
      'href',
      'mailto:info@augenzentrum.example',
    );
    await expect(page.getByRole('region', { name: 'Zu tun' }).getByRole('link')).toHaveCount(1);
    // The practices are part of the invoices, so the way back leads there.
    await expect(
      page
        .getByRole('navigation', { name: 'breadcrumb' })
        .getByRole('link', { name: 'Rechnungen' }),
    ).toHaveAttribute('href', '/invoices?group=provider');
  });

  test('is reached from the question about an invoice, once its contact is known', async ({
    page,
  }) => {
    const unknown = { ...PROVIDER, phone: null, email: null };
    await mockBackend(page, { populated: true, providers: [unknown] });
    await page.goto(`/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: 'Praxis fragen' }).click();
    const text = page.getByLabel('Text für die Praxis');
    await text.fill('Bitte um Erklärung.\nDanke');
    await expect(page.getByRole('link', { name: 'In E-Mail öffnen' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Telefon oder E-Mail eintragen' }).click();
    const dialog = page.getByRole('dialog', { name: 'Praxis ändern' });
    await dialog.getByLabel('Telefon').fill('+49 (0)30 23125-410');
    await dialog.getByLabel('E-Mail').fill('praxis@mustermann.example');
    await page.route(`**/api/providers/${PROVIDER.id}`, (route) => {
      const { phone, email } = route.request().postDataJSON() ?? PROVIDER;
      return route.fulfill({ json: { ...PROVIDER, phone, email } });
    });
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog).toBeHidden();

    await expect(text).toHaveValue('Bitte um Erklärung.\nDanke');
    await expect(page.getByRole('link', { name: 'In E-Mail öffnen' })).toHaveAttribute(
      'href',
      /^mailto:praxis@mustermann\.example\?subject=R%C3%BCckfrage.*&body=Bitte%20um%20Erkl%C3%A4rung\.%0D%0ADanke$/,
    );
    await expect(page.getByRole('link', { name: /^Anrufen/ })).toHaveAttribute('href', /^tel:/);
  });

  test('changes a practice and forgets a wrong spelling', async ({ page }) => {
    await setup(page);
    let sent: unknown;
    await page.route(`**/api/providers/${RING.id}`, (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      sent = route.request().postDataJSON();
      return route.fulfill({ json: RING });
    });
    await page.goto(`/providers/${RING.id}`);
    await page.getByRole('button', { name: 'Praxis ändern' }).click();
    const dialog = page.getByRole('dialog', { name: 'Praxis ändern' });
    await dialog.getByLabel('Telefon').fill(' 030 999 ');
    await dialog.getByRole('button', { name: 'Augenzentrurn vergessen' }).click();
    await dialog.getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual({
      name: RING.name,
      provider_type: 'arzt',
      phone: '030 999',
      email: RING.email,
      notes: null,
      aliases: [],
    });
  });

  test('merges a practice with the one it was misread from', async ({ page }) => {
    const misread = provider({
      id: '30000000-0000-4000-8000-000000000003',
      name: 'Kllnik am Pork',
      created_at: NOW,
    });
    await mockBackend(page, {
      populated: true,
      providers: [PARK, RING, misread],
      invoices: INVOICES,
    });
    let sent: unknown;
    await page.route(`**/api/providers/${PARK.id}/merge`, (route) => {
      sent = route.request().postDataJSON();
      return route.fulfill({ json: PARK });
    });
    await page.goto(`/providers/${misread.id}`);
    await page.getByRole('button', { name: 'Praxis ändern' }).click();
    const dialog = page.getByRole('dialog', { name: 'Praxis ändern' });
    await dialog.getByRole('button', { name: 'Klinik am Park' }).click();
    await expect(dialog.getByText(/„Klinik am Park“ gibt es schon/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Zusammenlegen' }).click();
    await expect(page).toHaveURL(new RegExp(`/providers/${PARK.id}$`));
    await expect(page.getByRole('heading', { level: 1, name: PARK.name })).toBeVisible();
    expect(sent).toEqual({ source_id: misread.id });
  });

  test('a misread name is asked about once and then known', async ({ page }) => {
    let posted: Record<string, unknown> = {};
    await mockBackend(page, {
      populated: true,
      providers: [PARK, RING],
      onInvoicePost: (body) => {
        posted = body;
        return { ...invoice({ ...INVOICES[0], id: INVOICE_ID }), positions: [] };
      },
    });
    await page.goto('/invoices/new');
    await stubScan(
      page,
      'Kllnik am Pork\nRechnungsdatum: 15.03.2026\n1  Beratung  2,3  10,72\nRechnungsbetrag: 10,72 EUR',
    );
    await uploadInvoice(page);
    await expect(page.getByText('Ist das „Klinik am Park“?')).toBeVisible();
    await page.getByRole('button', { name: 'Ja', exact: true }).click();
    await expect(headerOf(page)).toContainText('Klinik am Park');
    await expect(headerOf(page)).toContainText('Bekannte Praxis');
    await expect(headerOf(page)).toContainText('Krankenhaus');
    await page.getByRole('button', { name: 'Rechnung speichern' }).click();
    await expect(page).toHaveURL(new RegExp(`/invoices/${INVOICE_ID}$`));
    expect(posted).toMatchObject({
      provider_name: 'Klinik am Park',
      provider_type: 'krankenhaus',
      provider_alias: 'Kllnik am Pork',
    });
  });
});

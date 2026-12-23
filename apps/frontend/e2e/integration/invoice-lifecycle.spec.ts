// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The full invoice lifecycle driven through the UI against a real backend
// (issue #378). This is the check the mocked suite cannot do: every transition
// is written to SQLite as a status event, read back through the derived
// `status` object, and the amounts (`self_paid_amount`, per-position
// `refund_amount`) are recomputed server-side. A reload plus a direct API read
// at the end prove the state came from the database, not from component state.

import type { Page } from '@playwright/test';
import { expect, test } from './backend';
import { CURRENT_YEAR, scenarios } from './scenarios';

const PAID_ON = `${CURRENT_YEAR}-02-01`;

/** The step list of the invoice page. */
const stepsOf = (page: Page) => page.getByRole('list').filter({ hasText: /Geprüft|Nicht geprüft/ });

/** Per-position refund amounts of a persisted invoice, keyed by GOÄ-Ziffer. */
function refundsByZiffer(
  positions: { goae_number: string; refund_amount?: number | null }[],
): Record<string, number | null | undefined> {
  return Object.fromEntries(positions.map((p) => [p.goae_number, p.refund_amount]));
}

test('Prüfen, bezahlen, einreichen und abrechnen laufen end-to-end durch', async ({
  page,
  seed,
}) => {
  const { invoice } = await scenarios.baseline(seed);

  await page.goto(`/invoices/${invoice.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Praxis Dr. Nowak' })).toBeVisible();

  const steps = stepsOf(page);
  await expect(steps).toContainText('Geprüft');
  await expect(steps).toContainText('Nicht bezahlt');
  await expect(steps).toContainText('Nicht eingereicht');

  // ── Prüfung zurücknehmen und erneut prüfen ────────────────────────────────
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'Prüfung zurücknehmen' }).click();
  await expect(steps).toContainText('Nicht geprüft');
  // Paying and submitting stay locked until the invoice is geprüft.
  await expect(steps).toContainText('Erst nach der Prüfung');
  await expect(steps.getByRole('button', { name: /^Ist bezahlt/ })).toHaveCount(0);
  // The list beside the invoice follows.
  await expect(page.getByRole('link', { name: /Praxis Dr\. Nowak Prüfen/ })).toBeVisible();

  await page.getByRole('button', { name: 'Als geprüft markieren' }).click();
  await expect(steps).toContainText('Geprüft');

  // ── Bezahlen ──────────────────────────────────────────────────────────────
  await steps.getByRole('button', { name: /^Ist bezahlt/ }).click();
  await page.getByLabel('Zahlungsdatum').fill(PAID_ON);
  await page.getByRole('button', { name: 'Speichern, weiter zum Einreichen' }).click();

  // ── Einreichen ────────────────────────────────────────────────────────────
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}/submit$`));
  await page.getByRole('button', { name: 'Post' }).click();
  await page.getByRole('button', { name: 'Ist eingereicht' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}$`));
  await expect(steps).toContainText(`Am 01.02.${CURRENT_YEAR}`);
  await expect(steps).toContainText('per Post');

  // ── Abrechnung je Position eintragen ──────────────────────────────────────
  // Only the compliant Ziffer is recognised; the flagged one is rejected (0 €).
  await page.getByRole('link', { name: 'Abrechnung eintragen' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}/refund$`));
  await page.getByRole('button', { name: 'Je Position eintragen' }).click();
  await page.getByLabel(/^0001/).fill('10.72');
  await page.getByLabel(/^0005/).fill('0');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}$`));
  await expect(steps).toContainText('Abgerechnet');

  // ── Persistiert? Neu laden und beim Server gegenprüfen ────────────────────
  await page.reload();
  for (const title of ['Geprüft', 'Bezahlt', 'Eingereicht', 'Abgerechnet']) {
    await expect(steps).toContainText(title);
  }

  const persisted = await seed.getInvoice(invoice.id);
  expect(persisted.status).toMatchObject({
    review: 'geprüft',
    clarification: 'keine_rückfrage',
    payment: 'bezahlt',
    submission: 'erstattet',
    asked_on: null,
    paid_on: PAID_ON,
  });
  expect(refundsByZiffer(persisted.positions)).toEqual({ '0001': 10.72, '0005': 0 });
  // The anerkannte 10,72 € stay below the Selbstbehalt of 600 €, so nothing was paid out.
  expect(persisted.self_paid_amount).toBeCloseTo(27.03, 2);
  await expect(steps).toContainText('vom Selbstbehalt abgezogen');
  await expect(page.getByText(/^Vom Selbstbehalt abgezogen\s*10,72\s€$/)).toBeVisible();
  await expect(page.getByText(/^Selbst getragen\s*27,03\s€$/)).toBeVisible();
});

test('Klärung: fragen, Antwort steht aus, korrigierte Rechnung ersetzt die bisherige', async ({
  page,
  seed,
}) => {
  const { invoice } = await scenarios.baseline(seed);

  await page.goto(`/invoices/${invoice.id}`);
  const steps = stepsOf(page);

  // ── Fragen: Text aus den Auffälligkeiten, verschickt wird nichts ──────────
  await page.getByRole('button', { name: 'Praxis fragen' }).click();
  const text = steps.getByLabel('Text für die Praxis');
  await expect(text).toHaveValue(/Bei Ziffer 0005 steht Faktor 3,5\./);
  await expect(text).toHaveValue(/Mit freundlichen Grüßen\nMax Mustermann$/);
  await steps.getByRole('button', { name: 'Ich habe nachgefragt' }).click();
  await expect(steps).toContainText('In Klärung');

  // ── Auf der Startseite und in der Liste sichtbar ─────────────────────────
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Eintragen: Praxis Dr. Nowak' })).toBeVisible();
  await page.goto('/invoices');
  // Im Dezember ist das Zahlungsziel nah: Dann heißt es nachhaken statt warten.
  await page
    .getByRole('link', { name: /Praxis Dr\. Nowak (Praxis gefragt|Nachhaken, Antwort)/ })
    .click();

  // ── Neue Rechnung aufnehmen: gleiche Rechnung, neuer Inhalt ───────────────
  await page.getByRole('button', { name: 'Antwort eintragen' }).click();
  await steps.getByRole('link', { name: /^Neue Rechnung ist da/ }).click();
  await expect(page.getByRole('heading', { name: 'Neue Rechnung aufnehmen' })).toBeVisible();
  await page.getByRole('button', { name: 'Von Hand eintragen' }).click();
  await page.getByRole('button', { name: 'Rechnungsnummer und Zahlungsziel' }).click();
  await page.getByLabel('Rechnungsnummer', { exact: true }).fill('R-1001-K');
  await page.getByLabel('Rechnungsbetrag (€)').fill('21.44');
  await page.getByRole('button', { name: 'Rechnung speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}$`));
  await expect(steps).toContainText('Geklärt');
  await page.getByRole('button', { name: 'Verlauf' }).click();
  await expect(page.getByText(/vorher Nr\. R-1001, 27,03/)).toBeVisible();

  const persisted = await seed.getInvoice(invoice.id);
  expect(persisted.status).toMatchObject({ clarification: 'geklärt', asked_on: null });
  expect(persisted.invoice_number).toBe('R-1001-K');
  expect(persisted.total_amount).toBe(21.44);
  expect(persisted.positions).toHaveLength(0);
});

test('Verlauf und Sperren spiegeln die echten Serverregeln', async ({ page, seed }) => {
  const { invoice } = await scenarios.baseline(seed);
  await seed.markPaid(invoice.id, PAID_ON);

  await page.goto(`/invoices/${invoice.id}`);
  await expect(stepsOf(page)).toContainText('Bezahlt');

  // Edit-lock (paid or submitted) — only the practice and the notes can still be changed…
  await expect(page.getByRole('link', { name: 'Rechnung bearbeiten' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Praxis und Notizen ändern' }).click();
  await page.getByLabel('Praxis', { exact: true }).fill('Klinik am Park');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Klinik am Park' })).toBeVisible();
  expect(await seed.getInvoice(invoice.id)).toMatchObject({
    provider_name: 'Klinik am Park',
    total_amount: invoice.total_amount,
    status: { payment: 'bezahlt' },
  });
  // The practice behind it is corrected, not left behind next to a new one.
  await page.getByRole('link', { name: 'Zur Praxis' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Klinik am Park' })).toBeVisible();
  await expect(page.getByText(/ · 1 Rechnung · /)).toBeVisible();
  await page.goBack();
  // …and the check can no longer be taken back while a payment is booked.
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await expect(page.getByRole('menuitem', { name: 'Zahlung zurücknehmen' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Prüfung zurücknehmen' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The append-only event log is served by the backend, not synthesised client-side.
  await page.getByRole('button', { name: 'Verlauf' }).click();
  await expect(page.getByText('GOÄ-Prüfung abgeschlossen')).toBeVisible();
});

test('Eine Abrechnungsstelle entsteht mit der Rechnung und wird überall umbenannt', async ({
  page,
  seed,
}) => {
  const { insured } = await scenarios.baseline(seed);
  const capture = (provider_name: string, payee_name: string) =>
    seed.createInvoice({
      insured_person_id: insured.id,
      invoice_date: `${CURRENT_YEAR}-01-20`,
      provider_name,
      payee_name,
      total_amount: 50,
    });
  const first = await capture('Augenzentrum am Ring', 'Muster-Abrechnnug GmbH');
  const second = await capture('Klinik am Park', 'MUSTER ABRECHNNUG GMBH');
  expect(second.billing_service_id).toBe(first.billing_service_id);

  await page.goto('/invoices?group=provider');
  await page.getByRole('link', { name: /Muster-Abrechnnug GmbH/ }).click();
  await expect(page.getByText('Abrechnungsstelle · 2 Rechnungen')).toBeVisible();
  await page.getByRole('button', { name: 'Abrechnungsstelle ändern' }).click();
  await page.getByLabel('Name').fill('Muster-Abrechnung GmbH');
  await page.getByLabel('Kundenportal').fill('portal.muster-abrechnung.example');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Muster-Abrechnung GmbH' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /Kundenportal/ })).toHaveAttribute(
    'href',
    'https://portal.muster-abrechnung.example',
  );
  expect(await seed.getInvoice(second.id)).toMatchObject({ payee_name: 'Muster-Abrechnung GmbH' });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The full invoice lifecycle driven through the UI against a real backend
// (issue #378). This is the check the mocked suite cannot do: every transition
// is written to SQLite as a status event, read back through the derived
// `status` object, and the amounts (`self_paid_amount`, per-position
// `refund_amount`) are recomputed server-side. A reload plus a direct API read
// at the end prove the state came from the database, not from component state.

import { expect, test } from './backend';
import { CURRENT_YEAR, scenarios } from './scenarios';

const PAID_ON = `${CURRENT_YEAR}-02-01`;

/** Per-position refund amounts of a persisted invoice, keyed by GOÄ-Ziffer. */
function refundsByZiffer(
  positions: { goae_number: string; refund_amount?: number | null }[],
): Record<string, number | null | undefined> {
  return Object.fromEntries(positions.map((p) => [p.goae_number, p.refund_amount]));
}

test('Prüfung, Zahlung und Einreichung/Erstattung laufen end-to-end durch', async ({
  page,
  seed,
}) => {
  const { invoice } = await scenarios.baseline(seed);

  await page.goto(`/invoices/${invoice.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Praxis Dr. Nowak' })).toBeVisible();

  const workflow = page.locator('[data-slot="card"]').filter({ hasText: 'Workflow' });
  await expect(workflow).toContainText('Geprüft');
  await expect(workflow).toContainText('Offen');
  await expect(workflow).toContainText('Nicht eingereicht');

  // ── Track 1: Prüfung zurücknehmen und erneut prüfen ───────────────────────
  await workflow.getByRole('button', { name: 'Prüfung zurücknehmen' }).click();
  await expect(workflow).toContainText('Neu');
  // Both other tracks stay locked until the invoice is geprüft.
  await expect(workflow).toContainText('Erst nach der Prüfung möglich.');

  await workflow.getByRole('button', { name: 'Als geprüft markieren' }).click();
  await expect(workflow).toContainText('Geprüft');

  // ── Track 2: Zahlung an den Arzt ──────────────────────────────────────────
  await workflow.getByRole('button', { name: 'Als bezahlt markieren' }).click();
  await page.getByLabel('Zahlungsdatum').fill(PAID_ON);
  await workflow.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(workflow).toContainText('Bezahlt');

  // ── Track 3: Einreichung ──────────────────────────────────────────────────
  await workflow.getByRole('button', { name: 'Einreichen …' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}/submit$`));
  await page.getByRole('button', { name: 'Einreichung speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}$`));
  await expect(workflow).toContainText('Eingereicht');

  // ── Track 3: Erstattung je Position erfassen ──────────────────────────────
  // Only the compliant Ziffer is reimbursable; the flagged one is rejected (0 €).
  await workflow.getByRole('button', { name: 'Erstattung erfassen' }).click();
  await workflow.getByRole('tab', { name: 'Je Position' }).click();
  await workflow.getByLabel('Erstattungsbetrag für Position 0001').fill('10.72');
  await workflow.getByLabel('Erstattungsbetrag für Position 0005').fill('0');
  await workflow.getByRole('button', { name: 'Erstattung speichern' }).click();
  await expect(workflow).toContainText('Erstattet');

  // ── Persistiert? Neu laden und beim Server gegenprüfen ────────────────────
  await page.reload();
  await expect(workflow).toContainText('Geprüft');
  await expect(workflow).toContainText('Bezahlt');
  await expect(workflow).toContainText('Erstattet');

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
  await expect(page.getByText(/davon 10,72\s€ vom Selbstbehalt abgezogen/)).toBeVisible();
});

test('Klärung: fragen, Antwort steht aus, korrigierte Rechnung ersetzt die bisherige', async ({
  page,
  seed,
}) => {
  const { invoice } = await scenarios.baseline(seed);

  await page.goto(`/invoices/${invoice.id}`);
  const workflow = page.locator('[data-slot="card"]').filter({ hasText: 'Workflow' });

  // ── Fragen: Text aus den Auffälligkeiten, verschickt wird nichts ──────────
  await workflow.getByRole('button', { name: 'Praxis fragen' }).click();
  const text = workflow.getByLabel('Text für die Praxis');
  await expect(text).toHaveValue(/Bei Ziffer 0005 steht Faktor 3,5\./);
  await expect(text).toHaveValue(/Mit freundlichen Grüßen\nMax Mustermann$/);
  await workflow.getByRole('button', { name: 'Ich habe nachgefragt' }).click();
  await expect(workflow).toContainText('In Klärung');

  // ── Auf der Startseite und in der Liste sichtbar ─────────────────────────
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Eintragen: Praxis Dr. Nowak' })).toBeVisible();
  await page.goto('/invoices');
  // Im Dezember ist das Zahlungsziel nah: Dann heißt es nachhaken statt warten.
  await page
    .getByRole('link', { name: /Praxis Dr\. Nowak (Praxis gefragt|Nachhaken, Antwort)/ })
    .click();

  // ── Neue Rechnung aufnehmen: gleiche Rechnung, neuer Inhalt ───────────────
  await workflow.getByRole('button', { name: 'Antwort eintragen' }).click();
  await workflow.getByRole('link', { name: /^Neue Rechnung ist da/ }).click();
  await expect(page.getByRole('heading', { name: 'Neue Rechnung aufnehmen' })).toBeVisible();
  await page.getByLabel('Rechnungsnummer').fill('R-1001-K');
  await page.getByLabel('Rechnungsbetrag (€)').fill('21.44');
  await page.getByRole('button', { name: 'Rechnung speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.id}$`));
  await expect(workflow).toContainText('Geklärt');
  await expect(workflow).toContainText('vorher Nr. R-1001, 27,03');

  const persisted = await seed.getInvoice(invoice.id);
  expect(persisted.status).toMatchObject({ clarification: 'geklärt', asked_on: null });
  expect(persisted.invoice_number).toBe('R-1001-K');
  expect(persisted.total_amount).toBe(21.44);
  expect(persisted.positions).toHaveLength(0);
});

test('Statusverlauf und Sperren spiegeln die echten Serverregeln', async ({ page, seed }) => {
  const { invoice } = await scenarios.baseline(seed);
  await seed.markPaid(invoice.id, PAID_ON);

  await page.goto(`/invoices/${invoice.id}`);
  const workflow = page.locator('[data-slot="card"]').filter({ hasText: 'Workflow' });
  await expect(workflow).toContainText('Bezahlt');

  // Edit-lock (paid or submitted) — the detail page hides "Bearbeiten"…
  await expect(page.getByRole('link', { name: 'Bearbeiten' })).toHaveCount(0);
  // …and the review track can no longer be reverted while a payment is booked.
  await expect(workflow.getByRole('button', { name: 'Prüfung zurücknehmen' })).toBeDisabled();

  // The append-only event log is served by the backend, not synthesised client-side.
  await expect(workflow).toContainText('GOÄ-Prüfung abgeschlossen');
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Data-driven checks of the start page over the named seed scenarios (issue #378): the
// same spec runs against every precondition, so the fachliche Variantenbreite —
// several Personen/Verträge, tariffs with and without a meaningful Selbstbehalt,
// all combinations of payment and submission, and every Günstigerprüfungs-Ampel —
// is covered end-to-end instead of only in unit tests.

import type { Locator } from '@playwright/test';

import { expect, test } from './backend';
import { scenarios, type ScenarioName, type TodayEntry } from './scenarios';

async function expectEntry(line: Locator, { provider, reason, action }: TodayEntry) {
  await expect(line).toContainText(provider);
  await expect(line).toContainText(reason);
  const name = `${action}: ${provider}`;
  const control = line.getByRole('button', { name }).or(line.getByRole('link', { name }));
  await expect(control).toBeVisible();
}

for (const name of Object.keys(scenarios) as ScenarioName[]) {
  test(`Szenario "${name}": die Startseite zeigt je Rechnung den nächsten Schritt`, async ({
    page,
    seed,
  }) => {
    const { today } = await scenarios[name](seed);

    await page.goto('/');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: 'Heute zu tun' })).toBeVisible();
    await expect(main.getByText(today.summary, { exact: true })).toBeVisible();

    const [first, ...later] = today.tasks;
    if (first) {
      await expectEntry(main.locator('[data-slot="card"]').first(), first);
    } else {
      await expect(main.getByText('Alles erledigt')).toBeVisible();
    }

    const laterLines = main.getByRole('region', { name: 'Danach' }).getByRole('listitem');
    await expect(laterLines).toHaveCount(later.length);
    for (const [i, entry] of later.entries()) await expectEntry(laterLines.nth(i), entry);

    const waitingLines = main.getByRole('region', { name: 'Läuft gerade' }).getByRole('listitem');
    await expect(waitingLines).toHaveCount(today.waiting.length);
    for (const [i, entry] of today.waiting.entries()) await expectEntry(waitingLines.nth(i), entry);

    const outlooks = main.locator('a[href^="/family/persons/"]');
    await expect(outlooks).toHaveCount(today.outlooks.length);
    for (const [i, { person, text }] of today.outlooks.entries()) {
      await expect(outlooks.nth(i)).toContainText(person);
      await expect(outlooks.nth(i).getByText(text)).toBeVisible();
    }
  });
}

test('Bezahlen von der Startseite aus: speichern, zurücknehmen, weiter zum Einreichen', async ({
  page,
  seed,
}) => {
  const { invoices } = await scenarios.familie_zwei_vertraege(seed);
  const provider = 'Praxis Dr. Müller';
  const pay = page.getByRole('button', { name: `Ist bezahlt: ${provider}` });

  await page.goto('/');
  await pay.click();
  await page.getByRole('button', { name: 'Nur speichern' }).click();

  // Gone from the list without a reload; the focus does not get lost with the button.
  await expect(page.getByText(`${provider} ist als bezahlt gespeichert.`)).toBeVisible();
  await expect(pay).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  expect((await seed.getInvoice(invoices.erika.id)).status.payment).toBe('bezahlt');

  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(pay).toBeVisible();
  expect((await seed.getInvoice(invoices.erika.id)).status.payment).toBe('offen');

  await pay.click();
  await page.getByRole('button', { name: 'Speichern, weiter zum Einreichen' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoices.erika.id}/submit$`));
  expect((await seed.getInvoice(invoices.erika.id)).status.payment).toBe('bezahlt');
});

test('Behalten ist besser: nach dem Bezahlen führt nichts zum Einreichen', async ({
  page,
  seed,
}) => {
  await scenarios.sb_erreicht(seed);

  await page.goto('/');
  await page.getByRole('button', { name: 'Ist bezahlt: Praxis Dr. Hoffmann' }).click();
  await expect(page.getByRole('button', { name: /weiter zum Einreichen/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Alles erledigt')).toBeVisible();
});

test('Ohne Daten zeigen Startseite und Auswertung ihre Leerzustände', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Noch niemand mit einer Versicherung aufgenommen.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Erste Person aufnehmen' })).toBeVisible();

  await page.goto('/stats');
  await expect(
    page.getByText(
      'Noch keine Rechnungen oder versicherten Personen für eine Auswertung vorhanden.',
    ),
  ).toBeVisible();
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Tarifbausteine: what a person is insured with, what each part costs and when, and the
// yearly letter with new premiums for a whole contract.
import { component, fullCover } from '@selbstbehalt/shared/testing';
import { expect, test, type Page } from '@playwright/test';

import {
  COMPONENT_PATH,
  CONTRACT,
  CONTRACT_ID,
  HEALTH_COMPONENT,
  INSURED,
  INSURED_ID,
  insured,
  mockBackend,
  NOW,
  PERSON,
  PERSON_ID,
  PHONE,
} from './fixtures';

const LENA_ID = '40000000-0000-4000-8000-000000000004';
const LENA = insured({
  id: '40000000-0000-4000-8000-000000000001',
  person_id: LENA_ID,
  person_name: 'Lena Mustermann',
  components: [
    component({
      id: '40000000-0000-4000-8000-000000000002',
      insured_person_id: '40000000-0000-4000-8000-000000000001',
      premiums: [{ valid_from: '2026-01-01', monthly_premium: 168.5 }],
      created_at: NOW,
    }),
  ],
});

/** Mocks the backend with a household whose writes to `path` are answered and recorded. */
async function setup(page: Page, path: string, answer: (body: never) => object = () => ({})) {
  // The mock serves this very list, so an answer may change it.
  const household = [structuredClone(INSURED), structuredClone(LENA)];
  await mockBackend(page, {
    populated: true,
    persons: [PERSON, { ...PERSON, id: LENA_ID, name: LENA.person_name }],
    insured: household,
  });
  const writes: { method: string; body: unknown }[] = [];
  await page.route(`**/api/${path}`, async (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fallback();
    const body = route.request().postDataJSON() as never;
    writes.push({ method, body });
    if (method === 'DELETE') return route.fulfill({ status: 204 });
    return route.fulfill({ json: answer(body) });
  });
  return { household, writes };
}

/** What insures a person with this contract. */
const components = (page: Page) => page.getByRole('region', { name: CONTRACT.insurer_name });

test.use(PHONE);
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date(2026, 10, 20)));

test('stands on the page of the person and says what is missing', async ({ page }) => {
  await setup(page, 'none');
  await page.goto(`/family/persons/${PERSON_ID}`);
  await expect(components(page).getByRole('list').getByRole('link')).toHaveText([
    /Krankenversicherung\s+PrivatComfort · Selbstbehalt 500,00\s€\s+Leistungen fehlen noch\s+450,00\s€/,
    /Pflegeversicherung\s+58,90\s€/,
  ]);
  await expect(page.getByText(/^508,90\s€ im Monat/)).toBeVisible();

  await components(page)
    .getByRole('link', { name: /^Kranken/ })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Krankenversicherung');
  await expect(page.getByText(`${INSURED.person_name} · ${CONTRACT.insurer_name}`)).toBeVisible();
  await page
    .getByRole('navigation', { name: 'breadcrumb' })
    .getByRole('link', { name: INSURED.person_name })
    .click();
  await expect(components(page)).toBeVisible();
});

test('adds a component and leads to its benefits', async ({ page }) => {
  const id = '40000000-0000-4000-8000-000000000003';
  const { household, writes } = await setup(page, 'insured/*/components', (body) => {
    const added = component({ ...(body as object), id, insured_person_id: INSURED_ID });
    household[0]!.components.push(added);
    return added;
  });
  await page.goto(`/family/persons/${PERSON_ID}`);
  await page.getByRole('button', { name: '+ Baustein' }).click();
  const dialog = page.getByRole('dialog', { name: 'Baustein hinzufügen' });

  await dialog.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(dialog.getByText('Bitte die Art auswählen.')).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Art' }).click();
  await page.getByRole('option', { name: 'Auslandsversicherung' }).click();
  // It pays no invoice at home, so it is not suggested for the refund.
  const counts = dialog.getByRole('checkbox', { name: /^Zählt für/ });
  await expect(counts).not.toBeChecked();
  await dialog.getByRole('combobox', { name: 'Art' }).click();
  await page.getByRole('option', { name: 'Zahnversicherung' }).click();
  await expect(counts).toBeChecked();

  await dialog.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(dialog.getByText('Bitte den Beitrag eingeben.')).toBeVisible();
  await dialog.getByLabel('Tarif').fill('Zahn 90');
  await dialog.getByLabel('Beitrag im Monat (€)').fill('24.9');
  await dialog.getByLabel('Versichert seit').fill('2026-07-01');
  await dialog.getByRole('button', { name: 'Hinzufügen' }).click();

  await expect(page).toHaveURL(new RegExp(`/components/${id}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zahnversicherung');
  await expect(page.getByRole('link', { name: /^Leistungen\s+fehlen noch/ })).toBeVisible();
  expect(writes).toEqual([
    {
      method: 'POST',
      body: {
        kind: 'zahn',
        tariff_name: 'Zahn 90',
        self_retention: 0,
        bre_relevant: true,
        start_date: '2026-07-01',
        premiums: [{ valid_from: '2026-07-01', monthly_premium: 24.9 }],
      },
    },
  ]);
});

test('keeps every premium with the day it began', async ({ page }) => {
  const { household, writes } = await setup(page, 'tariff-components/*', (body) =>
    Object.assign(household[0]!.components[0]!, body),
  );
  await page.goto(COMPONENT_PATH);
  const premiums = page.getByRole('region', { name: 'Beitrag im Monat' });
  await expect(premiums.getByRole('listitem')).toHaveText([
    /ab 01\.01\.2026\s+Gilt jetzt\s+450,00\s€/,
    /ab 01\.01\.2025\s+420,00\s€/,
  ]);

  // In November the next one is that of the coming year.
  await premiums.getByRole('button', { name: 'Neuer Beitrag' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Gültig ab')).toHaveValue('2027-01-01');
  await dialog.getByLabel('Beitrag im Monat (€)').fill('480');
  await dialog.getByLabel('Gültig ab').fill('2025-01-01');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByText('Für denselben Tag gibt es schon einen Beitrag.')).toBeVisible();
  await dialog.getByLabel('Gültig ab').fill('2027-01-01');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(premiums.getByRole('listitem').first()).toHaveText(
    /ab 01\.01\.2027\s+Kommt noch\s+480,00\s€/,
  );

  await premiums.getByRole('button', { name: 'Beitrag ab 01.01.2025 ändern' }).click();
  await dialog.getByRole('button', { name: 'Diesen Beitrag löschen' }).click();
  await expect(premiums.getByRole('listitem')).toHaveCount(2);
  expect(writes.map(({ body }) => body)).toEqual([
    {
      premiums: [...HEALTH_COMPONENT.premiums, { valid_from: '2027-01-01', monthly_premium: 480 }],
    },
    {
      premiums: [HEALTH_COMPONENT.premiums[1], { valid_from: '2027-01-01', monthly_premium: 480 }],
    },
  ]);
});

test('changes tariff and Selbstbehalt, and names what the server refuses', async ({ page }) => {
  const { household, writes } = await setup(page, 'tariff-components/*', (body) =>
    Object.assign(household[0]!.components[0]!, body),
  );
  await page.goto(COMPONENT_PATH);
  await page.getByRole('button', { name: 'Baustein ändern' }).click();
  const dialog = page.getByRole('dialog', { name: 'Baustein ändern' });
  await expect(dialog.getByLabel('Beitrag im Monat (€)')).toBeHidden();
  await dialog.getByLabel('Selbstbehalt im Jahr (€)').fill('');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('keiner')).toBeVisible();
  expect(writes[0]!.body).toMatchObject({ self_retention: 0, tariff_name: 'PrivatComfort' });

  await page.route('**/api/tariff-components/*', (route) =>
    route.fulfill({
      status: 409,
      json: { error: { status: 409, message: 'Der Baustein lässt sich nicht löschen' } },
    }),
  );
  await page.getByRole('button', { name: 'Baustein löschen' }).click();
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(page.getByText('Der Baustein lässt sich nicht löschen')).toBeVisible();
});

test('deletes a component and returns to the person', async ({ page }) => {
  const { writes } = await setup(page, 'tariff-components/*');
  await page.goto(COMPONENT_PATH);
  await page.getByRole('button', { name: 'Baustein löschen' }).click();
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(components(page)).toBeVisible();
  expect(writes.map(({ method }) => method)).toEqual(['DELETE']);

  // The only one of a person has to stay.
  await page.goto(`/family/persons/${LENA_ID}/components/${LENA.components[0]!.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Krankenversicherung');
  await expect(page.getByRole('button', { name: 'Baustein löschen' })).toBeHidden();
});

test('saves the benefits of one component', async ({ page }) => {
  const { household, writes } = await setup(page, 'tariff-components/*', (body) =>
    Object.assign(household[0]!.components[0]!, body),
  );
  household[0]!.components[0]!.included_benefits = fullCover('ambulant');
  await page.goto(COMPONENT_PATH);
  await page.getByRole('link', { name: /^Leistungen\s+1 Bereich/ }).click();
  await page.getByRole('button', { name: /Leistungsbereich hinzufügen/ }).click();
  await page.getByLabel('Beihilfe-Satz (%)').last().fill('150');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Bitte die markierten Felder prüfen.')).toBeVisible();
  await expect(page.getByLabel('Beihilfe-Satz (%)').last()).toBeFocused();

  await page
    .getByRole('button', { name: /^Leistungsbereich .* entfernen$/ })
    .last()
    .click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`${COMPONENT_PATH}$`));
  expect(writes).toEqual([{ method: 'PUT', body: { included_benefits: fullCover('ambulant') } }]);
});

test('enters the new premiums of a contract in one go', async ({ page }) => {
  const { household, writes } = await setup(page, 'contracts/*/premiums', () => household);
  await page.goto(`/family/contracts/${CONTRACT_ID}`);
  await page.getByRole('link', { name: 'Neue Beiträge eintragen' }).click();
  await expect(page.getByLabel('Gültig ab')).toHaveValue('2027-01-01');
  const total = page.getByRole('paragraph').filter({ hasText: 'Im Monat' });
  await expect(total).toHaveText(/^Im Monat\s+677,40\s€$/);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText(/Alle Beiträge sind wie bisher/)).toBeVisible();

  const health = page.getByLabel(`Kranken für ${INSURED.person_name} bisher`);
  await health.fill('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText(/Bitte jeden Beitrag eingeben/)).toBeVisible();
  await health.fill('480.5');
  await page.getByLabel(/^Kranken für Lena/).fill('170');
  await expect(total).toHaveText(/^Im Monat\s+32,00\s€\s+mehr\s+709,40\s€$/);
  await page.getByRole('button', { name: 'Speichern' }).click();

  // The care insurance costs what it did, so nothing is written for it.
  await expect(page).toHaveURL(new RegExp(`/family/contracts/${CONTRACT_ID}$`));
  expect(writes).toEqual([
    {
      method: 'PUT',
      body: {
        valid_from: '2027-01-01',
        premiums: [
          { component_id: HEALTH_COMPONENT.id, monthly_premium: 480.5 },
          { component_id: LENA.components[0]!.id, monthly_premium: 170 },
        ],
      },
    },
  ]);
});

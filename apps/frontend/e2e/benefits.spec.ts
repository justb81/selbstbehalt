// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// The Leistungen of a Tarifbaustein: the list of areas, the page of one area, and taking
// them over from someone who is insured alike.
import type { IncludedBenefits, TariffComponentKind } from '@selbstbehalt/shared';
import { component, fullCover } from '@selbstbehalt/shared/testing';
import { expect, test, type Page } from '@playwright/test';

import {
  CARE_COMPONENT,
  COMPONENT_PATH,
  HEALTH_COMPONENT,
  insured,
  mockBackend,
  NOW,
  PERSON,
  PHONE,
} from './fixtures';

const BENEFITS_PATH = `${COMPONENT_PATH}/benefits`;
const LENA_ID = '40000000-0000-4000-8000-000000000004';
const LENA_COMPONENT_ID = '40000000-0000-4000-8000-000000000002';

const DENTAL: IncludedBenefits['benefits'][number] = {
  category: 'zahnersatz',
  waiting_period_months: 8,
  tiers: [
    { up_to: 5000, pct: 80 },
    { up_to: null, pct: 50 },
  ],
  annual_staffel: [
    { policy_year: 1, cumulative_cap: 1000 },
    { policy_year: 2, cumulative_cap: null },
  ],
};

interface Household {
  own?: IncludedBenefits | null;
  kind?: TariffComponentKind;
  /** What Lena's component contains. */
  other?: IncludedBenefits | null;
  /** What a second component of the same person contains. */
  second?: IncludedBenefits | null;
}

/** Max and Lena in one contract. Returns what was written, by component. */
async function setup(page: Page, { own, kind, other, second }: Household = {}) {
  const household = [
    insured({
      start_date: '2022-01-01',
      components: [
        component({ ...HEALTH_COMPONENT, kind: kind ?? 'kranken', included_benefits: own }),
        component({ ...CARE_COMPONENT, included_benefits: second }),
      ],
    }),
    insured({
      id: '40000000-0000-4000-8000-000000000001',
      person_id: LENA_ID,
      person_name: 'Lena Mustermann',
      components: [
        component({
          id: LENA_COMPONENT_ID,
          insured_person_id: '40000000-0000-4000-8000-000000000001',
          included_benefits: other,
          created_at: NOW,
        }),
      ],
    }),
  ];
  await mockBackend(page, {
    populated: true,
    persons: [PERSON, { ...PERSON, id: LENA_ID, name: 'Lena Mustermann' }],
    insured: household,
  });
  const writes: { id: string; benefits: IncludedBenefits | null }[] = [];
  await page.route('**/api/tariff-components/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const body = route.request().postDataJSON() as { included_benefits: IncludedBenefits | null };
    writes.push({ id, benefits: body.included_benefits });
    const target = household.flatMap(({ components }) => components).find((c) => c.id === id)!;
    return route.fulfill({ json: Object.assign(target, body) });
  });
  return writes;
}
const areas = (page: Page) =>
  page.getByRole('list', { name: 'Versicherte Bereiche' }).getByRole('link');

test.use(PHONE);
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date(2026, 10, 20)));

test('enters what a tariff pays, one area at a time', async ({ page }) => {
  const writes = await setup(page);
  await page.goto(COMPONENT_PATH);
  await page.getByRole('link', { name: /^Leistungen\s+fehlen noch/ }).click();
  await expect(page.getByText(/^Noch nichts eingetragen/)).toBeVisible();
  await page.getByRole('link', { name: '+ Ambulant' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ambulant');
  await expect(page.getByRole('button', { name: 'Bereich entfernen' })).toBeHidden();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page).toHaveURL(new RegExp(`${BENEFITS_PATH}$`));
  await expect(page.getByText('Ambulant gespeichert.')).toBeVisible();
  await expect(page.getByText(/Der Selbstbehalt geht davon noch ab/)).toBeVisible();

  await page.getByRole('link', { name: '+ Zahnersatz' }).click();
  await page.getByRole('button', { name: 'Je nach Betrag' }).click();
  await page.getByLabel('1. Stufe bis (€)').fill('5000');
  await page.getByLabel('1. Stufe (%)').fill('80');
  await page.getByLabel(/^darüber/).fill('50');
  await page.getByRole('switch', { name: /^Wartezeit/ }).click();
  await page.getByRole('switch', { name: /^Erste Jahre begrenzt/ }).click();
  await page.getByLabel(/^Im 1\. Jahr/).fill('1000');

  // The length of the waiting period is still missing.
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Bitte die Wartezeit in ganzen Monaten eingeben.')).toBeInViewport();
  await expect(page.getByLabel('Monate', { exact: true })).toBeFocused();
  await page.getByLabel('Monate', { exact: true }).fill('8');
  await expect(page.getByText('Vorbei seit 01.09.2022')).toBeVisible();
  await expect(page.getByText(/^5\.250,00\s€$/)).toBeVisible();
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(areas(page)).toHaveText([
    /Ambulant\s+100 %/,
    /Zahnersatz\s+8 Monate Wartezeit, erstes Jahr begrenzt\s+80 \/ 50 %/,
  ]);
  expect(writes.at(-1)).toEqual({
    id: HEALTH_COMPONENT.id,
    benefits: { benefits: [...fullCover('ambulant').benefits, DENTAL] },
  });
});

test('takes an area out again', async ({ page }) => {
  const writes = await setup(page, { own: { benefits: [DENTAL] } });
  await page.goto(BENEFITS_PATH);
  await areas(page).click();
  await page.getByRole('button', { name: 'Bereich entfernen' }).click();
  await page.getByRole('button', { name: 'Ja, entfernen' }).click();
  await expect(page.getByText('Was zahlt der Tarif?')).toBeVisible();
  // Without any area it is unknown what the tariff pays, not nothing.
  expect(writes).toEqual([{ id: HEALTH_COMPONENT.id, benefits: null }]);
});

test('names what the server refuses', async ({ page }) => {
  await setup(page);
  const message = 'Zahnersatz ist schon in einem anderen Baustein eingetragen';
  await page.route('**/api/tariff-components/*', (route) =>
    route.fulfill({ status: 409, json: { error: { status: 409, message } } }),
  );
  await page.goto(`${BENEFITS_PATH}/zahnersatz`);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zahnersatz');
});

test('leads to the component that already pays for an area', async ({ page }) => {
  await setup(page, { own: fullCover('ambulant'), second: fullCover('heilmittel') });
  await page.goto(BENEFITS_PATH);
  await expect(page.getByRole('link', { name: '+ Heilmittel' })).toBeHidden();
  await page.getByRole('link', { name: /^Heilmittel\s+Pflegeversicherung/ }).click();
  await expect(page).toHaveURL(new RegExp(`${CARE_COMPONENT.id}/benefits/heilmittel$`));
  await expect(page.getByRole('button', { name: 'Bereich entfernen' })).toBeVisible();
});

test('hands the benefits on, and asks before replacing any', async ({ page }) => {
  const own = fullCover('ambulant', 'stationaer');
  const writes = await setup(page, { own, other: fullCover('ambulant') });
  await page.goto(BENEFITS_PATH);
  await page.getByRole('button', { name: 'Auf Lena übertragen' }).click();
  await expect(page.getByText('Leistungen von Lena ersetzen?')).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Ja, ersetzen' }).click();
  await expect(page.getByText('Lena hat dieselben Leistungen.')).toBeVisible();
  expect(writes).toEqual([{ id: LENA_COMPONENT_ID, benefits: own }]);
});

test('takes the benefits over from someone who is insured alike', async ({ page }) => {
  const other = fullCover('ambulant');
  const writes = await setup(page, { other });
  await page.goto(BENEFITS_PATH);
  await page.getByRole('button', { name: 'Von Lena übernehmen' }).click();
  await expect(page.getByText('Lena hat dieselben Leistungen.')).toBeVisible();
  expect(writes).toEqual([{ id: HEALTH_COMPONENT.id, benefits: other }]);
});

test('knows components that pay no invoice', async ({ page }) => {
  const writes = await setup(page, { kind: 'sonstiges' });
  await page.goto(`${COMPONENT_PATH.replace(HEALTH_COMPONENT.id, CARE_COMPONENT.id)}/benefits`);
  await expect(page.getByText(/^Dieser Baustein zahlt in der Regel keine/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zahlt keine Rechnungen' })).toBeHidden();

  await page.goto(BENEFITS_PATH);
  await page.getByRole('button', { name: 'Zahlt keine Rechnungen' }).click();
  await expect(page.getByText('Dieser Baustein zahlt keine Rechnungen.')).toBeVisible();
  expect(writes).toEqual([{ id: HEALTH_COMPONENT.id, benefits: { benefits: [] } }]);
  await page.goto(COMPONENT_PATH);
  await expect(page.getByRole('link', { name: /^Leistungen\s+keine/ })).toBeVisible();
});

test('says when an area does not exist', async ({ page }) => {
  await setup(page);
  await page.goto(`${BENEFITS_PATH}/brillen`);
  await expect(page.getByText('Diesen Leistungsbereich gibt es nicht.')).toBeVisible();
});

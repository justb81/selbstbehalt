// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// „Familie": who is insured with what, whether submitting pays off this year, and the forms
// behind it.
import { breLadder, component, fullCover, position } from '@selbstbehalt/shared/testing';
import { expect, test, type Page } from '@playwright/test';

import {
  abortApi,
  CARE_COMPONENT,
  CONTRACT,
  CONTRACT_ID,
  HEALTH_COMPONENT,
  INSURED_ID,
  insured,
  INVOICE_ID,
  invoiceItem,
  mockBackend,
  NOW,
  PERSON,
  PERSON_ID,
  PHONE,
} from './fixtures';

const id = (n: number) => `50000000-0000-4000-8000-00000000000${n}`;

/** Max and Mia share a contract, Mia has a second one of her own, Ben is not insured yet. */
const MIA = { ...PERSON, id: id(1), name: 'Mia Mustermann', birth_date: '2018-05-04' };
const BEN = { ...PERSON, id: id(2), name: 'Ben Mustermann', birth_date: '2026-02-01' };
const DENTAL_CONTRACT = {
  ...CONTRACT,
  id: id(3),
  insurer_name: 'Beispiel-Zahn',
  contract_number: 'Z-77',
  type: 'zusatztarif',
};
const MAX_COVER = insured({
  start_date: '2020-01-01',
  // Two years without a claim, so submitting costs more than it pays for small sums.
  bre_structure: breLadder('2024-01-01'),
  components: [{ ...HEALTH_COMPONENT, included_benefits: fullCover('ambulant') }, CARE_COMPONENT],
});
const MIA_COVER = insured({
  id: id(4),
  person_id: MIA.id,
  person_name: MIA.name,
  kvnr: 'M987654321',
  start_date: '2020-01-01',
  components: [
    component({
      id: id(5),
      insured_person_id: id(4),
      self_retention: 300,
      premiums: [{ valid_from: '2026-01-01', monthly_premium: 168.5 }],
      created_at: NOW,
    }),
  ],
});
const MIA_DENTAL = insured({
  id: id(6),
  contract_id: DENTAL_CONTRACT.id,
  person_id: MIA.id,
  person_name: MIA.name,
  kvnr: null,
  components: [
    component({
      id: id(7),
      insured_person_id: id(6),
      kind: 'zahn',
      tariff_name: 'Zahn 90',
      premiums: [{ valid_from: '2026-01-01', monthly_premium: 12.4 }],
      created_at: NOW,
    }),
  ],
});

const paidInvoice = (invoiceId: string, date: string, amount: number) => {
  const item = invoiceItem({ id: invoiceId, invoice_date: date, total_amount: amount });
  return {
    ...item,
    status: { ...item.status, review: 'geprüft', payment: 'bezahlt' },
    positions: [
      position({
        id: invoiceId.replace(/^./, '6'),
        invoice_id: invoiceId,
        treatment_date: date,
        charged_amount: amount,
        eligible_amount: amount,
      }),
    ],
  };
};

/** Mocks this household; writes to `path` are answered and recorded, and `lists` may change. */
async function setup(page: Page, path = 'none') {
  // A copy, because the writes of one test must not reach the next one.
  const lists = structuredClone({
    persons: [PERSON, MIA, BEN],
    contracts: [CONTRACT, DENTAL_CONTRACT],
    insured: [MAX_COVER, MIA_COVER, MIA_DENTAL],
  });
  await mockBackend(page, { populated: true, ...lists });
  // Two invoices of Max, the later one of this year.
  await page.route('**/api/invoices?include=positions', (route) =>
    route.fulfill({
      json: [paidInvoice(INVOICE_ID, '2026-03-15', 340), paidInvoice(id(8), '2025-06-02', 90)],
    }),
  );
  const writes: { method: string; path: string; body: unknown }[] = [];
  await page.route(`**/api/${path}`, async (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fallback();
    const { pathname } = new URL(request.url());
    writes.push({ method: request.method(), path: pathname, body: request.postDataJSON() });
    if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
    const components = lists.insured.flatMap((person) => person.components);
    const target = [...Object.values(lists).flat(), ...components].find(({ id }) =>
      pathname.endsWith(id),
    );
    return route.fulfill({ json: Object.assign(target ?? {}, request.postDataJSON()) });
  });
  return { lists, writes };
}

const personPath = (personId = PERSON_ID) => `/family/persons/${personId}`;

test.use(PHONE);
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date(2026, 10, 20)));

test('lists everyone with premium and year, and the contracts below', async ({ page }) => {
  await setup(page);
  await page.goto('/family');
  await expect(page.getByText(/^689,80\s€ im Monat$/)).toBeVisible();
  const rows = page.locator('main').getByRole('listitem').getByRole('link');
  await expect(rows).toHaveText([
    /Ben\s+Nicht versichert/,
    /Max\s+Kranken, Pflege\s+508,90\s€\s+340,00\s€ gesammelt\s+lohnt ab 2\.626,18\s€/,
    /Mia\s+Kranken, Zahn\s+180,90\s€\s+Leistungen fehlen noch/,
    /AOK\s+Max, Mia/,
    /Beispiel-Zahn\s+Mia/,
  ]);

  await rows.filter({ hasText: 'Beispiel-Zahn' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Beispiel-Zahn');
  await page.getByRole('link', { name: /^Mia Mustermann/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mia Mustermann');
  // Insured twice, so each part says where.
  await expect(page.getByRole('region', { name: 'AOK' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Beispiel-Zahn' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'breadcrumb' })
    .getByRole('link', { name: 'Familie' })
    .click();
  await expect(rows).toHaveCount(5);
});

test('explains a year, and keeps the chosen one in the address', async ({ page }) => {
  await setup(page);
  await page.goto(personPath());
  const year = page.getByRole('region', { name: /Jahr/ });
  await expect(year.getByRole('heading', { level: 3 })).toHaveText(
    'Einreichen lohnt sich noch nicht',
  );
  await expect(year.getByText(/^Rückerstattung jetzt\s+Stufe 2 von 3/)).toBeVisible();
  await expect(year.getByText('Es fehlen')).toBeHidden();
  await year.getByRole('button', { name: 'Rechenweg' }).click();
  await expect(year.getByText('Es fehlen').locator('..')).toHaveText(/2\.286,18\s€/);

  await year.getByRole('combobox', { name: 'Jahr' }).click();
  await page.getByRole('option', { name: '2025' }).click();
  await expect(page).toHaveURL(/\?year=2025$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Jahr 2025' })).toBeVisible();
  await expect(year.getByRole('heading', { level: 3 })).toHaveText('Einreichen lohnt sich nicht');
  await expect(year.getByText(/^Rückerstattung jetzt/)).toBeHidden();

  await year.getByRole('link', { name: '1 Rechnung' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?person=${PERSON_ID}&year=2025$`));
});

test('has the numbers for the call at hand', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await setup(page);
  await page.goto(personPath());
  await page.getByRole('button', { name: 'Versichertennummer kopieren' }).click();
  await expect(page.getByText('Versichertennummer kopiert.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('A123456789');
});

test('changes a person and what the insurer knows about them', async ({ page }) => {
  const { writes } = await setup(page, '{persons,insured}/*');
  await page.goto(personPath(MIA.id));
  await page.getByRole('button', { name: 'Person ändern' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Mia Muster');
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mia Muster');

  const dental = page.getByRole('region', { name: 'Beispiel-Zahn' });
  await expect(dental.getByText('fehlt noch', { exact: true })).toBeVisible();
  await dental.getByRole('button', { name: /ändern$/ }).click();
  await page.getByRole('dialog').getByLabel('Versichert seit').fill('2025-07-01');
  await page.getByRole('dialog').getByLabel('Versichert bis').fill('2026-10-31');
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(dental.getByText('Beendet am 31.10.2026')).toBeVisible();
  // What has ended costs nothing any more.
  await expect(page.getByText(/^168,50\s€ im Monat/)).toBeVisible();
  expect(writes).toMatchObject([
    { path: `/api/persons/${MIA.id}`, body: { name: 'Mia Muster', birth_date: '2018-05-04' } },
    {
      path: `/api/insured/${MIA_DENTAL.id}`,
      body: { kvnr: null, start_date: '2025-07-01', end_date: '2026-10-31', notes: null },
    },
  ]);
});

test('takes a person out of a contract, or out of the family', async ({ page }) => {
  const { lists, writes } = await setup(page, '{persons,insured}/*');
  await page.goto(personPath(MIA.id));
  const menu = page.getByRole('button', { name: 'Weitere Aktionen' });
  await menu.click();
  await page.getByRole('menuitem', { name: 'Aus Vertrag mit Beispiel-Zahn entfernen' }).click();
  await expect(page.getByRole('alertdialog')).toContainText(
    'alle Rechnungen bei Beispiel-Zahn werden gelöscht',
  );
  lists.insured.pop();
  await page.getByRole('button', { name: 'Ja, entfernen' }).click();
  await expect(page.getByRole('region', { name: 'Beispiel-Zahn' })).toBeHidden();

  await menu.click();
  await page.getByRole('menuitem', { name: 'Person löschen' }).click();
  lists.insured.pop();
  lists.persons.splice(1, 1);
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(page).toHaveURL(/\/family$/);
  await expect(page.getByRole('link', { name: /^Mia/ })).toBeHidden();
  expect(writes.map(({ method, path }) => `${method} ${path}`)).toEqual([
    `DELETE /api/insured/${MIA_DENTAL.id}`,
    `DELETE /api/persons/${MIA.id}`,
  ]);
});

/** Answers whatever „Person aufnehmen" creates and adds it to the lists. */
async function answerCreates(page: Page, { lists, writes }: Awaited<ReturnType<typeof setup>>) {
  await page.route(/\/api\/(?:persons|contracts|contracts\/[^/]+\/insured)$/, (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const { pathname } = new URL(request.url());
    const body = request.postDataJSON();
    writes.push({ method: 'POST', path: pathname, body });
    const newId = `70000000-0000-4000-8000-00000000000${writes.length}`;
    if (pathname.endsWith('/persons')) {
      const created = { ...PERSON, ...body, id: newId };
      lists.persons.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (pathname.endsWith('/contracts')) {
      const created = { ...CONTRACT, ...body, id: newId };
      lists.contracts.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    const created = insured({
      ...body,
      id: newId,
      contract_id: pathname.split('/').at(-2),
      person_name: lists.persons.find(({ id }) => id === body.person_id)!.name,
      components: body.components.map((entered: object, i: number) =>
        component({
          ...entered,
          id: `80000000-0000-4000-8000-00000000000${i}`,
          insured_person_id: newId,
          created_at: NOW,
        }),
      ),
    });
    lists.insured.push(created);
    return route.fulfill({ status: 201, json: created });
  });
}

const step = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const next = (page: Page) => page.getByRole('button', { name: 'Weiter' }).click();

test('takes someone new in, insured like a sibling', async ({ page }) => {
  const context = await setup(page);
  await answerCreates(page, context);
  await page.goto('/family');
  await page.getByRole('link', { name: '+ Person aufnehmen' }).click();

  await expect(step(page, 'Wer ist neu dabei?')).toBeVisible();
  await page.getByLabel('Name').fill('Lea Mustermann');
  await page.getByLabel('Geburtsdatum').fill('2026-11-02');
  await next(page);

  await expect(step(page, 'Wo ist Lea versichert?')).toBeFocused();
  await page.getByRole('button', { name: `${CONTRACT.insurer_name} Wie Max und Mia` }).click();
  await next(page);

  // Mia is closest in age. What was entered is still there on the way back.
  await expect(step(page, 'Welche Bausteine hat Lea?')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mia', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.goBack();
  await expect(step(page, 'Wo ist Lea versichert?')).toBeVisible();
  await page.getByRole('button', { name: 'Zurück' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('Lea Mustermann');
  await next(page);
  await next(page);

  await expect(page.getByLabel('Versichert seit')).toHaveValue('2026-11-02');
  await page.getByLabel('Kranken: Beitrag im Monat in Euro').fill('155.5');
  await page.getByRole('button', { name: 'Lea aufnehmen' }).click();

  await expect(page).toHaveURL(/\/family\/persons\/7/);
  await expect(step(page, 'Lea Mustermann')).toBeVisible();
  await expect(page.getByText('Lea aufgenommen.')).toBeVisible();
  expect(context.writes).toMatchObject([
    { path: '/api/persons', body: { name: 'Lea Mustermann', birth_date: '2026-11-02' } },
    {
      path: `/api/contracts/${CONTRACT_ID}/insured`,
      body: {
        start_date: '2026-11-02',
        components: [
          {
            kind: 'kranken',
            self_retention: 300,
            premiums: [{ valid_from: '2026-11-02', monthly_premium: 155.5 }],
          },
        ],
      },
    },
  ]);

  // The finished steps are gone from the history.
  await page.goBack();
  await expect(page).toHaveURL(/\/family$/);
});

test('enters a new contract for someone who is not insured yet', async ({ page }) => {
  const context = await setup(page);
  await answerCreates(page, context);
  await page.goto(personPath(BEN.id));
  await page.getByRole('link', { name: 'Versicherung eintragen' }).click();

  await expect(step(page, 'Wo ist Ben versichert?')).toBeVisible();
  await expect(page.getByText('Schritt 1 von 2')).toBeVisible();
  await page.getByRole('button', { name: /^Neuer Vertrag/ }).click();
  await page.getByLabel('Versicherer').fill('Neue Kasse');
  // A child does not hold a contract, someone who already has one probably does.
  await expect(page.getByRole('button', { name: 'Max', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await next(page);

  await page.getByLabel('Kranken: Beitrag im Monat in Euro').fill('180');
  await page.getByRole('checkbox', { name: 'Pflege' }).uncheck();
  await page.getByRole('button', { name: 'Ben aufnehmen' }).click();
  await expect(page.getByText('Bitte den Beginn der Versicherung eingeben.')).toBeVisible();
  await page.getByLabel('Versichert seit').fill('2026-02-01');
  await page.getByRole('button', { name: 'Ben aufnehmen' }).click();

  await expect(page).toHaveURL(new RegExp(`/family/persons/${BEN.id}$`));
  await expect(page.getByRole('heading', { name: 'Neue Kasse' })).toBeVisible();
  expect(context.writes).toMatchObject([
    {
      path: '/api/contracts',
      body: { policyholder_id: PERSON_ID, insurer_name: 'Neue Kasse', start_date: '2026-02-01' },
    },
    { body: { person_id: BEN.id, components: [{ kind: 'kranken' }] } },
  ]);
});

test('takes someone of the family into a contract', async ({ page }) => {
  const context = await setup(page);
  await answerCreates(page, context);
  await page.goto(`/family/contracts/${CONTRACT_ID}`);
  await expect(page.getByText(/^Im Monat\s+677,40\s€$/)).toBeVisible();
  await page.getByRole('link', { name: '+ Person aufnehmen' }).click();

  await expect(step(page, 'Wer ist versichert?')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Mia/ })).toBeHidden();
  await page.getByRole('button', { name: /^Ben Mustermann/ }).click();
  await next(page);
  await page.getByRole('button', { name: 'Ben aufnehmen' }).click();

  await expect(step(page, 'Ben Mustermann')).toBeVisible();
  await expect(page.getByRole('heading', { name: CONTRACT.insurer_name })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: /^Ben Mustermann/ })).toBeVisible();
});

test('starts again after a reload, and keeps the answers when the server is gone', async ({
  page,
}) => {
  await setup(page);
  await page.goto('/family/new');
  await page.getByLabel('Name').fill('Lea Mustermann');
  await next(page);
  await expect(step(page, 'Wo ist Lea versichert?')).toBeVisible();
  await page.reload();
  await expect(step(page, 'Wer ist neu dabei?')).toBeVisible();

  await page.getByLabel('Name').fill('Lea Mustermann');
  await next(page);
  await page.getByRole('button', { name: `${CONTRACT.insurer_name} Wie Max und Mia` }).click();
  await next(page);
  await abortApi(page);
  await page.getByRole('button', { name: 'Lea aufnehmen' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lea aufnehmen' })).toBeEnabled();
  await expect(page).toHaveURL(/\/family\/new$/);
});

test('changes and deletes a contract', async ({ page }) => {
  const { lists, writes } = await setup(page, 'contracts/*');
  await page.goto(`/family/contracts/${DENTAL_CONTRACT.id}`);
  await page.getByRole('button', { name: 'Vertrag ändern' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/^Vers.*nummer|^Vertragsnummer/)
    .fill('Z-78');
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Z-78')).toBeVisible();

  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'Vertrag löschen' }).click();
  lists.contracts.pop();
  await page.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(page).toHaveURL(/\/family$/);
  await expect(page.getByRole('link', { name: /^Beispiel-Zahn/ })).toBeHidden();
  expect(writes.map(({ method }) => method)).toEqual(['PUT', 'DELETE']);
});

test('enters what comes back without a claim', async ({ page }) => {
  const { writes } = await setup(page, '{insured,tariff-components}/*');
  await page.goto(personPath());
  await page.getByRole('link', { name: /^Rückerstattung\s+1 bis 3 Beiträge/ }).click();
  await expect(page.getByRole('switch', { name: /^Die Kasse zahlt/ })).toBeChecked();
  const levels = page.getByRole('list').filter({ hasText: 'Nach 1 Jahr' }).getByRole('listitem');
  await expect(levels).toHaveText([
    /^Nach 1 Jahr\s+450,00\s€/,
    /^Nach 2 Jahren\s+900,00\s€/,
    /^Ab 3 Jahren\s+1\.350,00\s€/,
  ]);

  await page.getByRole('button', { name: 'Nach 1 Jahr: mehr' }).click();
  await page.getByRole('button', { name: '+ Weitere Stufe' }).click();
  await expect(page.getByLabel('Ab 4 Jahren', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Letzte Stufe entfernen' }).click();
  await page.getByRole('button', { name: 'Pflege' }).click();
  // Both premiums count now.
  await expect(levels.last()).toHaveText(/1\.526,70\s€/);
  await page.getByLabel('Ab 3 Jahren', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('alert')).toHaveText(/für jede Stufe/);
  await page.getByLabel('Ab 3 Jahren', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page).toHaveURL(new RegExp(`${personPath()}$`));
  await expect(page.getByRole('link', { name: /^Rückerstattung\s+1,5 bis 4/ })).toBeVisible();
  expect(writes).toMatchObject([
    { path: `/api/tariff-components/${CARE_COMPONENT.id}`, body: { bre_relevant: true } },
    {
      path: `/api/insured/${INSURED_ID}`,
      body: {
        bre_structure: {
          type: 'staffel',
          levels: [
            { claim_free_years: 1, bre_years: 1.5, pct_of_premium: 100 },
            { claim_free_years: 2, bre_years: 2, pct_of_premium: 100 },
            { claim_free_years: 3, bre_years: 4, pct_of_premium: 100 },
          ],
          current_streak_start: '2024-01-01',
        },
      },
    },
  ]);
});

test('enters fixed amounts, or that nothing comes back', async ({ page }) => {
  const { writes } = await setup(page, 'insured/*');
  await page.goto(`${personPath()}/bre/${INSURED_ID}`);
  await page.getByRole('button', { name: 'Euro', exact: true }).click();
  for (const [label, amount] of [
    ['Nach 1 Jahr', '300'],
    ['Nach 2 Jahren', '600'],
    ['Ab 3 Jahren', '900'],
  ] as const) {
    await page.getByLabel(label, { exact: true }).fill(amount);
  }
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByRole('link', { name: /^Rückerstattung\s+300,00\s€ bis 900,00\s€/ }).click();

  await page.getByRole('switch', { name: /^Die Kasse zahlt/ }).click();
  await expect(page.getByRole('button', { name: '+ Weitere Stufe' })).toBeHidden();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('link', { name: /^Rückerstattung\s+keine/ })).toBeVisible();
  expect(writes.at(-1)!.body).toEqual({ bre_structure: null });
});

test('names the insurer on the start page where someone has two contracts', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  const outlook = page.getByRole('region', { name: /^Lohnt sich Einreichen/ });
  await expect(outlook.getByRole('link')).toHaveCount(3);
  for (const { insurer_name } of [CONTRACT, DENTAL_CONTRACT]) {
    await expect(
      outlook.getByRole('link', { name: `${MIA.name} ${insurer_name}` }),
    ).toHaveAttribute('href', personPath(MIA.id));
  }
  await expect(outlook.getByRole('link', { name: PERSON.name })).not.toContainText(
    CONTRACT.insurer_name,
  );
});

test('names a person who is gone', async ({ page }) => {
  await setup(page);
  await page.goto(personPath(id(0)));
  await expect(page.getByText('Diese Person gibt es nicht mehr.')).toBeVisible();
});

test.describe('on a wide screen', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test('keeps the list beside an opened person', async ({ page }) => {
    await setup(page);
    await page.goto('/family');
    await page.getByRole('link', { name: /^Max/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Max Mustermann');
    const list = page.getByRole('region', { name: 'Familie' });
    await expect(list.getByRole('link', { name: /^Max\s/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await list.getByRole('link', { name: /^AOK/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('AOK');
    // The forms take the page for themselves.
    await page.getByRole('link', { name: 'Neue Beiträge eintragen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Neue Beiträge');
    await expect(list).toBeHidden();
  });
});

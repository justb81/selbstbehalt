// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Accessibility regression coverage (issues #29, #379): axe-core scans of every
// route and the states it renders — empty, populated, form error, open dialog —
// plus keyboard/focus tests for what axe structurally cannot see (focus traps,
// Escape, focus return, tab order). Runs against the dev server like
// smoke.spec.ts / scan.spec.ts, with the backend mocked (fixtures.ts) — there
// is no live backend in this e2e project.
import AxeBuilder from '@axe-core/playwright';
import { invoiceStatus } from '@selbstbehalt/shared/testing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  BILLING_SERVICE,
  BILLING_SERVICE_ID,
  COMPONENT_PATH,
  CONTRACT,
  CONTRACT_ID,
  INSURED,
  INSURED_ID,
  INVOICE,
  INVOICE_ID,
  abortApi,
  insured,
  invoiceItem,
  mockBackend,
  mockCamera,
  PERSON,
  PERSON_ID,
  PHONE,
  PROVIDER,
  PROVIDER_ID,
  pointCameraAt,
  stubScan,
  uploadInvoice,
  unfoldBenefitArea,
} from './fixtures';

/** The mobile bottom nav is `sm:hidden`, so its tests need a sub-640px viewport. */
const MOBILE_VIEWPORT = { width: 390, height: 844 };

// Just enough bytes to look like a SQLite file to the picker; the import itself
// is never sent — the dialog is closed by Escape.
const SQLITE = Buffer.from('SQLite format 3\0');

/**
 * Resolves once no CSS transition or animation is still running. axe reads the
 * colours of the frame it happens to see, so a toast or dialog that is still
 * fading in gets reported with a blended, too low contrast. Endless animations
 * (spinner, skeleton pulse) are ignored.
 */
async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // Two frames, so a transition triggered on mount has started.
    const nextFrames = () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const running = () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === 'running' &&
            animation.effect?.getComputedTiming().iterations !== Infinity,
        );
    await nextFrames();
    for (let pending = running(); pending.length > 0; pending = running()) {
      // A cancelled animation rejects; it is over just the same.
      await Promise.allSettled(pending.map((animation) => animation.finished));
      await nextFrames();
    }
  });
}

/** Runs an axe scan restricted to WCAG 2.0/2.1 A+AA and asserts zero violations. */
async function expectNoViolations(page: Page): Promise<void> {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
}

/** Asserts that focus is on `container` or inside it. */
async function expectFocusWithin(container: Locator, message?: string): Promise<void> {
  expect(await container.evaluate((el) => el.contains(document.activeElement)), message).toBe(true);
}

/**
 * Tabs forward from the currently focused element until an element with id
 * `untilId` has focus, returning the ids seen along the way (`''` for elements
 * without one). Used to assert the *relative* order of the labelled fields
 * without pinning the unnamed stops (scanner buttons, dropzone) in between.
 *
 * Consecutive repeats are collapsed: Chromium's `<input type="date">` exposes
 * its day/month/year segments as separate Tab stops, all reported as the same
 * host element, which is one field for the purposes of field order.
 */
async function tabbedIdsUntil(page: Page, untilId: string, max = 60): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => document.activeElement?.id ?? '');
    if (id !== seen.at(-1)) seen.push(id);
    if (id === untilId) return seen;
  }
  throw new Error(`never reached #${untilId} within ${max} Tab presses; saw: ${seen.join(', ')}`);
}

/** A route state that is scanned as soon as it has rendered. */
interface RouteState {
  path: string;
  /** What the mocked backend holds; unset for a route that renders without one. */
  populated?: boolean;
  /** All of these are visible once the state has rendered. */
  ready: (page: Page) => Locator[];
  /** Additionally in the DOM, though not necessarily visible. */
  attached?: (page: Page) => Locator;
}

const ROUTES: RouteState[] = [
  {
    path: '/',
    populated: false,
    ready: (page) => [page.getByText('Noch keine Verträge angelegt.')],
  },
  {
    path: '/',
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { name: /^Rechnung von .* prüfen$/ }),
      page.getByRole('heading', { name: /^Lohnt sich Einreichen/ }),
    ],
  },
  {
    path: '/invoices',
    populated: false,
    ready: (page) => [page.getByText('Noch keine Rechnungen vorhanden.')],
  },
  {
    path: '/invoices',
    populated: true,
    ready: (page) => [page.getByRole('region', { name: 'Zu tun' })],
  },
  {
    path: '/invoices?group=provider',
    populated: true,
    ready: (page) => [
      page.getByRole('link', { name: PROVIDER.name }),
      page.getByRole('region', { name: 'Abrechnungsstellen' }),
    ],
  },
  {
    path: `/providers/${PROVIDER_ID}`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: PROVIDER.name }),
      page.getByRole('region', { name: 'Zu tun' }),
    ],
  },
  {
    path: `/billing-services/${BILLING_SERVICE_ID}`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: BILLING_SERVICE.name }),
      page.getByRole('region', { name: 'Rechnet ab für' }),
    ],
  },
  // The choice how to capture; the form behind it is in the core flows below.
  {
    path: '/invoices/new',
    populated: true,
    ready: (page) => [page.getByRole('heading', { level: 1, name: 'Rechnung erfassen' })],
    attached: (page) => page.getByLabel('Rechnungsdateien (Bilder oder PDFs)'),
  },
  {
    path: `/invoices/${INVOICE_ID}/edit`,
    populated: true,
    ready: (page) => [page.getByRole('heading', { level: 1 })],
  },
  // review = neu: the forms behind the invoice page say why they are not due yet. Their
  // other states are in the core flows below.
  {
    path: `/invoices/${INVOICE_ID}/refund`,
    populated: true,
    ready: (page) => [page.getByRole('link', { name: 'Zur Rechnung' })],
  },
  {
    path: '/family',
    populated: false,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Familie' }),
      page.getByText('Noch niemand aufgenommen.'),
    ],
  },
  {
    path: '/family',
    populated: true,
    ready: (page) => [
      page.getByRole('link', { name: /^Max Kranken, Pflege/ }),
      page.getByRole('link', { name: new RegExp(`^${CONTRACT.insurer_name}`) }),
    ],
  },
  {
    path: `/family/persons/${PERSON_ID}`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: PERSON.name }),
      page.getByRole('heading', { level: 3, name: /^Einreichen lohnt sich/ }),
      page.getByRole('link', { name: /^Krankenversicherung/ }),
    ],
  },
  {
    path: `/family/persons/${PERSON_ID}/bre/${INSURED_ID}`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Rückerstattung' }),
      page.getByRole('switch', { name: /^Die Kasse zahlt Beiträge zurück/ }),
    ],
  },
  {
    path: `/family/contracts/${CONTRACT_ID}`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: CONTRACT.insurer_name }),
      page.getByRole('link', { name: new RegExp(`^${PERSON.name}`) }),
    ],
  },
  {
    path: '/family/contracts/new',
    populated: false,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Neuer Vertrag' }),
      page.getByText('Noch keine Personen vorhanden.'),
    ],
  },
  {
    path: '/family/contracts/new',
    populated: true,
    ready: (page) => [page.getByLabel('Person auswählen *')],
  },
  {
    path: '/family/persons/new',
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Neue Person' }),
      page.getByLabel('Name *'),
      page.getByLabel('Geburtsdatum'),
    ],
  },
  {
    path: COMPONENT_PATH,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Krankenversicherung' }),
      page.getByText('Gilt jetzt'),
    ],
  },
  {
    path: `${COMPONENT_PATH}/benefits`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Leistungen' }),
      page.getByRole('link', { name: '+ Ambulant' }),
    ],
  },
  {
    path: `${COMPONENT_PATH}/benefits/zahnersatz`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Zahnersatz' }),
      page.getByRole('heading', { name: 'Probe' }),
    ],
  },
  {
    path: `/family/contracts/${CONTRACT_ID}/premiums`,
    populated: true,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Neue Beiträge' }),
      page.getByLabel(/^Kranken/),
    ],
  },
  {
    path: '/stats',
    populated: false,
    ready: (page) => [
      page.getByRole('heading', { level: 1, name: 'Auswertung' }),
      page.getByText('Noch keine Rechnungen oder versicherten Personen für eine Auswertung'),
    ],
  },
  {
    path: '/stats',
    populated: true,
    ready: (page) => [
      page.getByText('Kosten vs. Erstattungen', { exact: true }),
      page.getByText('BRE-Verlauf', { exact: true }),
    ],
  },
  {
    path: '/settings',
    ready: (page) => [page.getByRole('heading', { level: 1, name: 'Einstellungen' })],
  },
];

test.describe('axe: routes', () => {
  for (const { path, populated, ready, attached } of ROUTES) {
    const state = populated === undefined ? 'no backend' : populated ? 'populated' : 'empty';
    test(`axe: ${path} (${state})`, async ({ page }) => {
      if (populated !== undefined) await mockBackend(page, { populated });
      await page.goto(path);
      for (const locator of ready(page)) await expect(locator).toBeVisible();
      if (attached) await expect(attached(page)).toBeAttached();
      await expectNoViolations(page);
    });
  }
});

test.describe('axe: core flows', () => {
  test('start page — with an invoice that is under way', async ({ page }) => {
    await mockBackend(page, {
      populated: true,
      invoiceStatus: { review: 'geprüft', payment: 'bezahlt', submission: 'eingereicht' },
    });
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Läuft gerade' })).toBeVisible();
    await expectNoViolations(page);
  });

  test('start page — the payment dialog keeps the focus and gives it back', async ({ page }) => {
    await mockBackend(page, {
      populated: true,
      invoiceStatus: { review: 'geprüft', clarification: 'geklärt' },
    });
    await page.goto('/');
    const pay = page.getByRole('button', { name: /^Ist bezahlt: / });
    await pay.click();
    const dialog = page.getByRole('dialog', { name: 'Wann bezahlt?' });
    await expect(dialog).toBeVisible();
    await expectNoViolations(page);
    await expectFocusWithin(dialog);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(pay).toBeFocused();
  });

  test('start page — the transfer as a code, as data and with a new account', async ({ page }) => {
    const status = invoiceStatus({ review: 'geprüft' });
    const open = invoiceItem({ iban: 'DE89370400440532013000', status });
    const paid = invoiceItem({
      id: '20000000-0000-4000-8000-000000000005',
      iban: 'DE02120300000000202051',
      status: { ...status, payment: 'bezahlt', paid_on: '2026-02-01' },
    });
    await mockBackend(page, { populated: true, invoices: [open, paid] });
    await page.goto('/');
    await page.getByRole('button', { name: /^Überweisen: / }).click();
    const dialog = page.getByRole('dialog', { name: 'Überweisen' });
    await expect(dialog.getByText('Die IBAN ist neu')).toBeVisible();
    await expectNoViolations(page);
    await dialog.getByRole('button', { name: 'Stimmt so' }).click();
    await expect(dialog.getByRole('img', { name: 'GiroCode' })).toBeVisible();
    await expectNoViolations(page);
    await dialog.getByRole('button', { name: 'Daten kopieren' }).click();
    await expect(dialog.getByRole('button', { name: 'IBAN kopieren' })).toBeVisible();
    await expectNoViolations(page);
    await dialog.getByRole('button', { name: 'GiroCode zeigen' }).click();
    await dialog.getByRole('button', { name: 'Überweisungsdaten ändern' }).click();
    const fields = page.getByRole('dialog', { name: 'Überweisungsdaten' });
    await expect(fields.getByLabel('IBAN')).toBeVisible();
    await expectNoViolations(page);
    await expectFocusWithin(fields);
  });

  test('invoices list — with person filter and the search field open', async ({ page }) => {
    const other = insured({
      id: '20000000-0000-4000-8000-000000000004',
      person_id: '20000000-0000-4000-8000-000000000001',
      person_name: 'Alice Anders',
    });
    await mockBackend(page, { populated: true, insured: [INSURED, other] });
    await page.goto('/invoices');
    await page.getByRole('button', { name: 'Suchen' }).click();
    await expect(page.getByLabel('Rechnungen durchsuchen')).toBeFocused();
    await expectNoViolations(page);
  });

  test('invoice detail — including its menu and the delete confirmation', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto(`/invoices/${INVOICE_ID}`);
    await expect(
      page.getByRole('heading', { level: 1, name: INVOICE.provider_name }),
    ).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Verlauf' }).click();
    await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('menuitem', { name: 'Rechnung löschen' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expectNoViolations(page);
  });

  // The Klärung step (ADR-0021) in each of its forms: findings with the question to
  // the practice, and the answer once one is outstanding.
  test('invoice detail — asking the practice and recording its answer', async ({ page }) => {
    await mockBackend(page, { populated: true, invoiceStatus: { review: 'geprüft' } });
    await page.goto(`/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: 'Praxis fragen' }).click();
    await expect(page.getByLabel('Text für die Praxis')).toBeVisible();
    await expect(page.getByRole('link', { name: 'In E-Mail öffnen' })).toBeVisible();
    await expectNoViolations(page);

    await mockBackend(page, {
      populated: true,
      invoiceStatus: {
        review: 'geprüft',
        clarification: 'in_klärung',
        asked_on: '2026-03-20',
      },
    });
    await page.goto(`/invoices/${INVOICE_ID}`);
    await page.getByRole('button', { name: 'Antwort eintragen' }).click();
    await expect(page.getByText('Was sagt die Praxis?')).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('link', { name: /^Neue Rechnung ist da/ }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Neue Rechnung aufnehmen' }),
    ).toBeVisible();
    await expectNoViolations(page);
  });

  // On a locked invoice the pencil opens the two texts that stay editable.
  test('invoice detail — changing name and notes of a paid invoice', async ({ page }) => {
    await mockBackend(page, {
      populated: true,
      invoiceStatus: { review: 'geprüft', payment: 'bezahlt', paid_on: '2026-03-20' },
    });
    await page.goto(`/invoices/${INVOICE_ID}`);
    const pencil = page.getByRole('button', { name: 'Praxis und Notizen ändern' });
    await pencil.click();
    const dialog = page.getByRole('dialog', { name: 'Rechnung ändern' });
    await expect(dialog.getByLabel('Praxis')).toHaveValue(INVOICE.provider_name);
    await expectNoViolations(page);
    await expectFocusWithin(dialog);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(pencil).toBeFocused();
  });

  // The page preview and the parsed position rows only exist after a scan, so
  // the unscanned form above cannot cover them. A <canvas> in particular is an
  // unlabelled graphic to axe unless it is named. The same goes for the question
  // about a person who stands only in the address.
  test('invoice new form after a scan, with the page preview and the question who it is for', async ({
    page,
  }) => {
    const other = insured({
      id: '20000000-0000-4000-8000-000000000004',
      person_id: '20000000-0000-4000-8000-000000000001',
      person_name: 'Alice Anders',
    });
    await mockBackend(page, { populated: true, insured: [INSURED, other] });
    await page.goto('/invoices/new');
    await expect(page.getByRole('heading', { level: 1, name: 'Rechnung erfassen' })).toBeVisible();

    await stubScan(
      page,
      [
        'Praxis Dr. med. Mustermann',
        'Alice Anders',
        'Rechnungsdatum: 15.03.2026',
        '250 Blutentnahme 2,3 5,36',
        '75 Krankheitsbericht 3,5 26,53',
      ].join('\n'),
    );
    await uploadInvoice(page);

    await expect(
      page.getByRole('heading', { name: /^1 von 2 Positionen fällt auf/ }),
    ).toBeFocused();
    await expect(page.getByRole('img', { name: /Vorschau der gescannten Rechnung/ })).toBeVisible();
    await expect(page.getByText('Ist die Rechnung für Alice Anders?')).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Andere Person' }).click();
    await expect(page.getByLabel('Versicherte Person')).toBeFocused();
    await page.getByRole('button', { name: 'Rechnungsangaben ändern' }).click();
    await expect(page.getByLabel('Praxis *')).toBeVisible();
    await expectNoViolations(page);

    const change = page.getByRole('button', { name: 'Position 2 ändern' });
    await change.click();
    const dialog = page.getByRole('dialog', { name: 'Position ändern' });
    await expect(dialog.getByText(/Krankheits- und Befundbericht/)).toBeVisible();
    await dialog.getByRole('button', { name: /^Datum, Beschreibung/ }).click();
    await expect(dialog.getByLabel('Beschreibung', { exact: true })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(change).toBeFocused();
  });

  test('invoice new form asking which practice it is', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/invoices/new');
    await stubScan(
      page,
      'Praxis Dr. med. Mustermonn\nRechnungsdatum: 15.03.2026\n250 Blutentnahme 2,3 5,36',
    );
    await uploadInvoice(page);
    await expect(page.getByText(`Ist das „${PROVIDER.name}“?`)).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Andere Praxis' }).click();
    await expect(page.getByLabel('Praxis *')).toBeFocused();
    await expect(page.getByRole('group', { name: 'Bekannte Praxen' })).toBeVisible();
    await expectNoViolations(page);
  });

  test('practice — changing it and merging it with another one', async ({ page }) => {
    const other = {
      ...PROVIDER,
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Klinik am Park',
    };
    await mockBackend(page, { populated: true, providers: [PROVIDER, other] });
    await page.goto(`/providers/${PROVIDER_ID}`);
    const pencil = page.getByRole('button', { name: 'Praxis ändern' });
    await pencil.click();
    const dialog = page.getByRole('dialog', { name: 'Praxis ändern' });
    await expectFocusWithin(dialog);
    await expectNoViolations(page);

    await dialog.getByLabel('Name').fill(other.name);
    await expect(dialog.getByRole('button', { name: 'Zusammenlegen' })).toBeVisible();
    await expectNoViolations(page);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(pencil).toBeFocused();
  });

  test('billing service — changing it and merging it with another one', async ({ page }) => {
    const other = {
      ...BILLING_SERVICE,
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Verrechnungsstelle Nord',
    };
    await mockBackend(page, { populated: true, billingServices: [BILLING_SERVICE, other] });
    await page.goto(`/billing-services/${BILLING_SERVICE_ID}`);
    const pencil = page.getByRole('button', { name: 'Abrechnungsstelle ändern' });
    await pencil.click();
    const dialog = page.getByRole('dialog', { name: 'Abrechnungsstelle ändern' });
    await expectFocusWithin(dialog);
    await expect(dialog.getByRole('button', { name: other.name })).toBeVisible();
    await expectNoViolations(page);

    await dialog.getByRole('button', { name: other.name }).click();
    await expect(dialog.getByRole('button', { name: 'Zusammenlegen' })).toBeVisible();
    await expectNoViolations(page);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(pencil).toBeFocused();
  });

  test('invoice new form after a scan that is hardly readable', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/invoices/new');
    await stubScan(page, 'Praxis Dr. med. Mustermann');
    await uploadInvoice(page);
    await expect(page.getByRole('heading', { name: 'Die Rechnung ist kaum lesbar' })).toBeFocused();
    await expectNoViolations(page);
  });

  // /invoices/:id/submit renders three different bodies depending on the
  // invoice's derived status tracks (#230), so all three are scanned.
  test('invoice submit form — blocked, create and correction mode', async ({ page }) => {
    // review = neu: not submittable yet, so the route explains why instead.
    await mockBackend(page, { populated: true });
    await page.goto(`/invoices/${INVOICE_ID}/submit`);
    await expect(page.getByRole('heading', { level: 1, name: 'Einreichen' })).toBeVisible();
    await expect(page.getByText('Prüfe die Rechnung, bevor du sie einreichst.')).toBeVisible();
    await expectNoViolations(page);

    // review = geprüft + nicht_eingereicht: the verdict and the actual form.
    await mockBackend(page, { populated: true, invoiceStatus: { review: 'geprüft' } });
    await page.goto(`/invoices/${INVOICE_ID}/submit`);
    await expect(page.getByLabel('Eingereicht am')).toBeVisible();
    await expect(page.getByRole('button', { name: 'App' })).toBeVisible();
    await expectNoViolations(page);

    // submission = eingereicht: the same form as the correction mode, prefilled
    // from GET /api/invoices/:id/submission.
    await mockBackend(page, {
      populated: true,
      invoiceStatus: { review: 'geprüft', submission: 'eingereicht' },
    });
    await page.goto(`/invoices/${INVOICE_ID}/submit`);
    await expect(page.getByRole('heading', { level: 1, name: 'Einreichung ändern' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible();
    await expectNoViolations(page);
  });

  test('invoice refund form — blocked, one amount and per position', async ({ page }) => {
    await mockBackend(page, { populated: true, invoiceStatus: { review: 'geprüft' } });
    await page.goto(`/invoices/${INVOICE_ID}/refund`);
    await expect(page.getByText('Eine Abrechnung gibt es erst')).toBeVisible();
    await expectNoViolations(page);

    await mockBackend(page, {
      populated: true,
      invoiceStatus: { review: 'geprüft', submission: 'eingereicht' },
    });
    await page.goto(`/invoices/${INVOICE_ID}/refund`);
    await expect(page.getByLabel('Von der Kasse anerkannt (€)')).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Je Position eintragen' }).click();
    await expect(page.getByLabel(/^1/)).toBeVisible();
    await expectNoViolations(page);
  });

  test('person — the calculation and both dialogs', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto(`/family/persons/${PERSON_ID}`);
    await page.getByRole('button', { name: 'Rechenweg' }).click();
    await expect(page.getByText('Es fehlen')).toBeVisible();
    await expectNoViolations(page);

    for (const [opener, title] of [
      ['Person ändern', 'Person ändern'],
      [`Versicherung bei ${CONTRACT.insurer_name} ändern`, 'Versicherung ändern'],
    ] as const) {
      await page.getByRole('button', { name: opener }).click();
      await expect(page.getByRole('dialog', { name: title })).toBeVisible();
      await expectNoViolations(page);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }
  });

  test('premium refund — the levels of the ladder', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto(`/family/persons/${PERSON_ID}/bre/${INSURED_ID}`);
    await page.getByRole('switch', { name: /^Die Kasse zahlt/ }).click();
    await expect(page.getByLabel('Nach 1 Jahr', { exact: true })).toBeVisible();
    await expectNoViolations(page);
  });

  // The two forms behind the contract page (issue #465).
  test('contract — edit dialog and the form that takes a person in', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto(`/family/contracts/${CONTRACT_ID}`);

    await page.getByRole('button', { name: 'Vertrag ändern' }).click();
    await expect(page.getByRole('dialog', { name: 'Vertrag bearbeiten' })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('button', { name: '+ Person aufnehmen' }).click();
    await expect(page.getByRole('combobox', { name: /^Person/ })).toBeFocused();
    await expectNoViolations(page);
  });

  test('tariff component — its dialogs and a Leistungsbereich with every rule', async ({
    page,
  }) => {
    await mockBackend(page, { populated: true });
    await page.goto(COMPONENT_PATH);

    await page.getByRole('button', { name: 'Baustein ändern' }).click();
    await expect(page.getByRole('dialog', { name: 'Baustein ändern' })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('button', { name: 'Neuer Beitrag' }).click();
    await expect(page.getByRole('dialog', { name: 'Neuer Beitrag' })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('link', { name: /^Leistungen/ }).click();
    await page.getByRole('link', { name: '+ Zahnersatz' }).click();
    await unfoldBenefitArea(page);
    await expectNoViolations(page);
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByText('Bitte einen Betrag in Euro eingeben.')).toBeVisible();
    await expectNoViolations(page);
  });

  // The inline-new-person branch of the Versicherungsnehmer block swaps in other
  // labelled controls than the person picker the route table scans.
  test('contract new form — inline-new-person branch', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/family/contracts/new');
    await page.getByRole('checkbox', { name: 'Neue Person anlegen' }).check();
    await expect(page.getByLabel('Name *')).toBeVisible();
    await expectNoViolations(page);
  });

  // The toasts are the one surface that used to pick its own theme: sonner falls
  // back to `prefers-color-scheme` when given none, so an OS dark preference put
  // rich-color text on a dark toast in an otherwise light app — below AA, and
  // invisible to every scan above, which all run under the default light
  // preference. Scan the error toast under a dark preference too.
  test('toasts meet contrast under an OS dark preference', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await mockBackend(page, { populated: true });
    await abortApi(page);

    await page.goto('/family');
    await expect(page.getByText('Server nicht erreichbar')).toBeVisible();
    await expectNoViolations(page);
  });

  // Issue #396: same class of route state on a list whose covers did not load.
  test('family — unvollständig geladen', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await abortApi(page, '/api/insured');

    await page.goto('/family');
    await expect(page.getByText(/^Die Versicherungen konnten nicht geladen werden/)).toBeVisible();
    await expectNoViolations(page);
  });

  // Issue #381: the unreachable-backend state is a route state like any other —
  // a global toast, page-level error panels and "—" placeholders in the tiles.
  test('stats — Server nicht erreichbar', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await abortApi(page, '/api/stats/');

    await page.goto('/stats');
    await expect(page.getByText('Server nicht erreichbar')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Jahres-Kennzahlen' })).toContainText('—');
    await expectNoViolations(page);
  });

  test('start page — Server nicht erreichbar', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await abortApi(page);

    await page.goto('/');
    await expect(page.getByText('Daten konnten nicht geladen werden')).toBeVisible();
    await expectNoViolations(page);
  });

  // The DB import is the one destructive action in the app; its confirmation
  // used to be a hand-built `role="alertdialog"` div without a focus trap
  // (issue #462) and is now the shared AlertDialog.
  test('settings — the DB import confirmation dialog', async ({ page }) => {
    await page.goto('/settings');
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: 'backup.sqlite', mimeType: 'application/x-sqlite3', buffer: SQLITE });

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expectNoViolations(page);

    // Opening moves focus into the dialog, Escape closes it again.
    await expectFocusWithin(dialog);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

// Validation errors are rendered by `<Alert role="alert">` and are the only DOM
// state in which the forms' error text exists at all — scanning the pristine
// form never covers it.
test.describe('axe: form validation error states', () => {
  test('person new form rejects a blank name', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/family/persons/new');
    // A single space satisfies the native `required` check, so submission
    // reaches the app's own `name.trim()` validation.
    await page.getByLabel('Name *').fill(' ');
    await page.getByRole('button', { name: 'Person anlegen' }).click();

    await expect(page.getByRole('alert')).toHaveText('Bitte den Namen eingeben.');
    await expectNoViolations(page);
  });

  test('contract new form rejects a blank inline person name', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/family/contracts/new');
    await page.getByLabel('Versicherungsgesellschaft *').fill('DEVK');
    await page.getByRole('checkbox', { name: 'Neue Person anlegen' }).check();
    await page.getByRole('button', { name: 'Vertrag anlegen' }).click();

    await expect(page.getByRole('alert')).toHaveText('Bitte den Namen der neuen Person eingeben.');
    await expectNoViolations(page);
  });

  test('invoice new form rejects a missing practice', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/invoices/new');
    await page.getByRole('button', { name: 'Von Hand eintragen' }).click();
    // The form is `novalidate`, so its own checks run on an untouched form.
    await page.getByRole('button', { name: 'Rechnung speichern' }).click();

    await expect(page.getByRole('alert')).toHaveText('Bitte den Namen der Praxis eingeben.');
    await expectNoViolations(page);
  });
});

test.describe('axe: capturing on a phone', () => {
  test.use(PHONE);

  test('the camera, a page that is hard to read, and the pages so far', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await mockCamera(page);
    await page.goto('/invoices/new');
    await pointCameraAt(page, 'readable');
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Seite aufnehmen' }).click();
    await expect(page.getByRole('button', { name: 'Fertig' })).toBeVisible();
    await expectNoViolations(page);

    await page.getByRole('button', { name: '1 Seite ansehen' }).click();
    await expect(page.getByRole('heading', { name: '1 Seite aufgenommen' })).toBeFocused();
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Weitere Seite' }).click();
    await pointCameraAt(page, 'washed-out');
    await page.getByRole('button', { name: 'Weitere Seite aufnehmen' }).click();
    await page.getByRole('button', { name: 'Fertig' }).click();
    await expect(page.getByRole('heading', { name: 'Seite 2 ist zu blass' })).toBeFocused();
    await expectNoViolations(page);
  });
});

test.describe('axe: mobile bottom navigation', () => {
  test.use({ viewport: MOBILE_VIEWPORT });

  test('below the family', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/family');
    const nav = page.getByRole('navigation', { name: 'Mobile Navigation' });
    await expect(nav.getByRole('link', { name: 'Familie' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('link', { name: /^Max Kranken/ })).toBeVisible();
    await expectNoViolations(page);
  });
});

test.describe('keyboard operability', () => {
  test('skip-link is the first Tab stop and moves focus to the main content', async ({ page }) => {
    await mockBackend(page, { populated: false });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'selbstbehalt' })).toBeVisible();

    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Zum Inhalt springen' });
    await expect(skipLink).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
  });

  // axe validates the dialog's static ARIA; the focus contract (trap, Escape,
  // return to the opener) is invisible to it and is what actually decides
  // whether a keyboard user can get back out of a destructive confirmation.
  test('delete confirmation traps focus, closes on Escape and restores the opener', async ({
    page,
  }) => {
    await mockBackend(page, { populated: true });
    await page.goto(`/invoices/${INVOICE_ID}`);
    const menuButton = page.getByRole('button', { name: 'Weitere Aktionen' });
    await menuButton.click();
    await page.getByRole('menuitem', { name: 'Rechnung löschen' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();

    // Opening moves focus into the dialog rather than leaving it on the opener.
    await expectFocusWithin(dialog);

    // Tabbing cycles inside the dialog instead of escaping into the page behind.
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      await expectFocusWithin(dialog, `focus left the dialog after ${i + 1} Tab press(es)`);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  // The Rechnungskopf is the a11y-critical part of the capture flow: every
  // required field must be reachable by Tab, in the order it is read.
  test('invoice form exposes its fields to Tab in visual order', async ({ page }) => {
    await mockBackend(page, { populated: true });
    await page.goto('/invoices/new');
    await page.getByRole('button', { name: 'Von Hand eintragen' }).click();
    const insured = page.locator('#field-insured');
    await expect(insured).toBeVisible();
    await page.getByRole('button', { name: 'Rechnungsnummer und Zahlungsziel' }).click();

    await insured.focus();
    const seen = await tabbedIdsUntil(page, 'field-notes');
    const formFields = [
      'field-total',
      'field-provider',
      'field-type',
      'field-date',
      'field-number',
      'field-due-date',
      'field-notes',
    ];
    // Filtered, not compared wholesale: the controls of the positions sit between
    // the Rechnungskopf and the notes and are not this assertion's subject.
    expect(seen.filter((id) => formFields.includes(id))).toEqual(formFields);
  });
});

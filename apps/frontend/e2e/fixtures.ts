// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// The backend mocks of the e2e specs that run without a live backend (those
// projects only start the frontend dev/preview servers), and the page helpers
// more than one spec needs.
import {
  billingService,
  component,
  invoice,
  MUSTERMANN_MAX,
  position,
  provider,
  STEIGERUNG_FLAG_REASON,
} from '@selbstbehalt/shared/testing';
import { expect, type Locator, type Page } from '@playwright/test';
import type { InvoiceStatus } from '@selbstbehalt/shared';

export const NOW = '2026-01-01T00:00:00.000Z';
export const PERSON_ID = '10000000-0000-4000-8000-000000000001';
export const CONTRACT_ID = '10000000-0000-4000-8000-000000000002';
export const INSURED_ID = '10000000-0000-4000-8000-000000000003';
export const INVOICE_ID = '10000000-0000-4000-8000-000000000004';
export const PROVIDER_ID = '10000000-0000-4000-8000-000000000008';
export const BILLING_SERVICE_ID = '10000000-0000-4000-8000-000000000009';
const POSITION_OK_ID = '10000000-0000-4000-8000-000000000005';
const POSITION_FLAGGED_ID = '10000000-0000-4000-8000-000000000006';
const SUBMISSION_ID = '10000000-0000-4000-8000-000000000007';

export const PERSON = {
  id: PERSON_ID,
  ...MUSTERMANN_MAX,
  created_at: NOW,
};

export const CONTRACT = {
  id: CONTRACT_ID,
  policyholder_id: PERSON_ID,
  insurer_name: 'AOK',
  contract_number: 'V-1',
  type: 'vollversicherung',
  start_date: '2020-01-01',
  end_date: null,
  notes: null,
  created_at: NOW,
};

/** Where the pages of {@link HEALTH_COMPONENT} are. */
export const COMPONENT_PATH = `/insured/${INSURED_ID}/components/10000000-0000-4000-8000-000000000012`;

export const HEALTH_COMPONENT = component({
  id: '10000000-0000-4000-8000-000000000012',
  insured_person_id: INSURED_ID,
  tariff_name: 'PrivatComfort',
  self_retention: 500,
  premiums: [
    { valid_from: '2025-01-01', monthly_premium: 420 },
    { valid_from: '2026-01-01', monthly_premium: 450 },
  ],
  created_at: NOW,
});

export const CARE_COMPONENT = component({
  id: '10000000-0000-4000-8000-000000000013',
  insured_person_id: INSURED_ID,
  kind: 'pflege',
  bre_relevant: false,
  premiums: [{ valid_from: '2026-01-01', monthly_premium: 58.9 }],
  created_at: NOW,
});

export const INSURED = {
  id: INSURED_ID,
  contract_id: CONTRACT_ID,
  person_id: PERSON_ID,
  person_name: PERSON.name,
  kvnr: 'A123456789',
  bre_structure: null,
  components: [HEALTH_COMPONENT, CARE_COMPONENT],
  start_date: null,
  end_date: null,
  notes: null,
  created_at: NOW,
};

/** A versicherte Person as `GET /api/insured` returns it: {@link INSURED} with `overrides`. */
export function insured(overrides: Partial<typeof INSURED> = {}) {
  return { ...INSURED, ...overrides };
}

export const PROVIDER = provider({
  id: PROVIDER_ID,
  name: 'Praxis Dr. med. Mustermann',
  phone: '030 23125 410',
  email: 'praxis@mustermann.example',
  notes: null,
  aliases: ['Praxis Dr. rned. Mustermann'],
  created_at: NOW,
});

export const BILLING_SERVICE = billingService({
  id: BILLING_SERVICE_ID,
  phone: '030 23125 700',
  portal_url: 'https://portal.muster-abrechnung.example/',
  notes: null,
  created_at: NOW,
});

const POSITIONS = [
  position({
    id: POSITION_OK_ID,
    invoice_id: INVOICE_ID,
    goae_number: '1',
    quantity: 1,
    treatment_date: '2026-03-15',
    description: 'Beratung',
    multiplier: 2.3,
    base_amount: 10,
    charged_amount: 23,
    eligible_amount: 23,
    refund_amount: null,
    is_valid: true,
    flag_reason: null,
  }),
  position({
    id: POSITION_FLAGGED_ID,
    invoice_id: INVOICE_ID,
    goae_number: '5',
    quantity: 1,
    treatment_date: '2026-03-15',
    description: 'Untersuchung',
    multiplier: 3.5,
    base_amount: 10,
    charged_amount: 35,
    eligible_amount: 31.89,
    refund_amount: null,
    is_valid: false,
    flag_reason: STEIGERUNG_FLAG_REASON,
  }),
];

// `GET /api/invoices` returns bare invoices (invoiceListSchema); positions are
// only present on the `GET /api/invoices/:id` detail shape — mixing them up trips
// the client's strict Zod validation and silently renders an error state.
export const INVOICE_LIST_ITEM = invoice({
  id: INVOICE_ID,
  insured_person_id: INSURED_ID,
  invoice_date: '2026-03-15',
  payment_due_date: '2026-04-14',
  invoice_number: 'R-2026-001',
  provider_id: PROVIDER_ID,
  provider_name: PROVIDER.name,
  provider_type: null,
  total_amount: 58,
  payee_name: BILLING_SERVICE.name,
  billing_service_id: BILLING_SERVICE_ID,
  file_path: null,
  ocr_raw: null,
  notes: null,
  eligible_amount: 54.89,
  self_paid_amount: 0,
  created_at: NOW,
});

export const INVOICE = { ...INVOICE_LIST_ITEM, positions: POSITIONS };

/** An invoice as the list returns it: {@link INVOICE_LIST_ITEM} with `overrides`. */
export function invoiceItem(overrides: Partial<typeof INVOICE_LIST_ITEM> = {}) {
  return { ...INVOICE_LIST_ITEM, ...overrides };
}

// `GET /api/invoices/:id/submission` — only reached once the invoice is `eingereicht`:
// the invoice page shows it, /invoices/:id/submit corrects it (#230).
export const SUBMISSION = {
  id: SUBMISSION_ID,
  invoice_id: INVOICE_ID,
  submitted_at: '2026-03-20T10:00:00.000Z',
  submitted_via: 'post',
  expected_refund: 54.89,
  refund_date: null,
};

export const BRE_HISTORY = {
  insured_person_id: INSURED_ID,
  years: [
    { year: 2025, streak_years: 1, bre_amount: 0, projected_bre: 900 },
    { year: 2026, streak_years: 2, bre_amount: 900, projected_bre: 1800 },
  ],
};

/**
 * Simulates an unreachable backend: every request whose **pathname** starts with
 * `prefix` is aborted, everything else falls through to the handlers registered
 * before it.
 *
 * Matching the pathname instead of a `**\/api\/**` glob is deliberate. Under
 * `vite dev` the app's own modules are served from their source paths, so that
 * glob also aborts `/src/lib/api/index.ts` — which breaks the app shell itself
 * ("Internal Error") instead of only the backend, and tests the wrong thing.
 */
export async function abortApi(page: Page, prefix = '/api/'): Promise<void> {
  await page.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    return pathname.startsWith(prefix) ? route.abort('failed') : route.fallback();
  });
}

/** What {@link mockBackend} serves. */
export interface MockBackendOptions {
  /** One person, Vertrag, versicherte Person and invoice — or an empty household. */
  populated: boolean;
  /**
   * Patches the fixture invoice's derived status tracks, for routes that only
   * render past a given state — e.g. /invoices/:id/submit needs
   * `review: 'geprüft'` for its form and `submission: 'eingereicht'` for the
   * correction mode.
   */
  invoiceStatus?: Partial<InvoiceStatus>;
  /** Replaces the list of persons. */
  persons?: (typeof PERSON)[];
  /** Replaces the list of practices. */
  providers?: (typeof PROVIDER)[];
  /** Replaces the list of billing services. */
  billingServices?: (typeof BILLING_SERVICE)[];
  /** Replaces the list of versicherte Personen. */
  insured?: (typeof INSURED)[];
  /**
   * Replaces the list of invoices. Their detail carries no positions, and the
   * detail of any other id is not mocked.
   */
  invoices?: (typeof INVOICE_LIST_ITEM)[];
  /** Answers `POST /api/invoices`: gets the request body, returns the response body. */
  onInvoicePost?: (body: Record<string, unknown>) => object;
}

/** Wires up mocks for the backend the covered routes call. */
export async function mockBackend(page: Page, options: MockBackendOptions): Promise<void> {
  const { populated, onInvoicePost } = options;
  const persons = options.persons ?? (populated ? [PERSON] : []);
  const contracts = populated ? [CONTRACT] : [];
  const providers = options.providers ?? (populated ? [PROVIDER] : []);
  const billingServices = options.billingServices ?? (populated ? [BILLING_SERVICE] : []);
  const insuredList = options.insured ?? (populated ? [INSURED] : []);
  const status = { ...INVOICE.status, ...options.invoiceStatus };
  const invoice = { ...INVOICE, status };
  const invoices = options.invoices ?? (populated ? [{ ...INVOICE_LIST_ITEM, status }] : []);
  const details = options.invoices?.map((item) => ({ ...item, positions: [] }));
  const listWithPositions = details ?? (populated ? [invoice] : []);

  // Reachability probe (#381): the "Server nicht erreichbar" retry calls it, and
  // the dev server would otherwise proxy it to a dead backend (a 500, which the
  // reachability rules correctly read as "the server answered").
  await page.route('**/api/health', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { status: 'ok', service: 'selbstbehalt-backend', db: 'up' } })
      : route.fallback(),
  );

  await page.route('**/api/persons', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: persons }) : route.fallback(),
  );
  await page.route('**/api/persons/*', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: PERSON }) : route.fallback(),
  );
  await page.route('**/api/contracts', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: contracts }) : route.fallback(),
  );
  await page.route('**/api/contracts/*', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: CONTRACT }) : route.fallback(),
  );
  await page.route('**/api/contracts/*/insured', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: insuredList }) : route.fallback(),
  );
  await page.route('**/api/insured/*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const found = insuredList.find((item) => item.id === id);
    return found ? route.fulfill({ json: found }) : route.fallback();
  });
  await page.route('**/api/providers', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: providers }) : route.fallback(),
  );
  await page.route('**/api/providers/*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const found = providers.find((item) => item.id === id);
    return found ? route.fulfill({ json: found }) : route.fallback();
  });
  await page.route('**/api/billing-services', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: billingServices })
      : route.fallback(),
  );
  await page.route('**/api/billing-services/*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const found = billingServices.find((item) => item.id === id);
    return found ? route.fulfill({ json: found }) : route.fallback();
  });
  // Flat list across all contracts (#463). Registered *after* `**/api/insured/*`
  // so it wins for the bare path; `*` never matches a `/`, so the two do not
  // overlap and no fallback juggling is needed.
  await page.route('**/api/insured*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/insured') return route.fallback();
    const contractId = url.searchParams.get('contract_id');
    return route.fulfill({
      json: contractId ? insuredList.filter((ip) => ip.contract_id === contractId) : insuredList,
    });
  });
  await page.route('**/api/invoices*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/invoices') return route.fallback();
    // `?include=positions` returns the list *with* line items in one request (#463).
    if (url.searchParams.get('include') === 'positions') {
      return route.fulfill({ json: listWithPositions });
    }
    return route.fulfill({ json: invoices });
  });
  await page.route('**/api/invoices/*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!details) return route.fulfill({ json: invoice });
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const detail = details.find((item) => item.id === id);
    return detail ? route.fulfill({ json: detail }) : route.fallback();
  });
  // Loaded when „Verlauf" is opened on the invoice page.
  await page.route('**/api/invoices/*/events', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fallback(),
  );
  await page.route('**/api/invoices/*/submission', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: SUBMISSION }) : route.fallback(),
  );
  await page.route('**/api/stats/year/*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const year = Number(new URL(route.request().url()).pathname.split('/').pop());
    return route.fulfill({
      json: populated
        ? {
            year,
            invoice_count: 1,
            total_amount: 58,
            eligible_amount: 54.89,
            self_paid_amount: 0,
            refund_amount: 0,
            bre_amount: 0,
          }
        : {
            year,
            invoice_count: 0,
            total_amount: 0,
            eligible_amount: 0,
            self_paid_amount: 0,
            refund_amount: 0,
            bre_amount: 0,
          },
    });
  });
  await page.route('**/api/stats/bre/*', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: populated ? BRE_HISTORY : { insured_person_id: INSURED_ID, years: [] },
        })
      : route.fallback(),
  );
  // Playwright matches the last registered route first, so this has to stay after
  // the `**/api/invoices*` read mock above.
  if (onInvoicePost) {
    await page.route('**/api/invoices', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ json: onInvoicePost(route.request().postDataJSON()) })
        : route.fallback(),
    );
  }
}

/** On a contract's detail page: the form for a new versicherte Person with the BRE ladder. */
export async function openInsuredForm(page: Page): Promise<void> {
  await page.getByRole('button', { name: '+ Person hinzufügen' }).click();
  await page.getByRole('checkbox', { name: 'BRE-Staffel konfigurieren' }).click();
  await expect(page.getByRole('columnheader', { name: 'Leistungsfreie Jahre' })).toBeVisible();
}

/**
 * On the benefits page of a Tarifbaustein: adds an area and unfolds its three repeaters
 * (Erstattungsstaffel, Summengrenzen, Aufbaujahre).
 */
export async function addFullBenefitArea(page: Page): Promise<void> {
  await page.getByRole('checkbox', { name: 'Enthaltene Leistungen konfigurieren' }).click();
  await page.getByRole('button', { name: /Leistungsbereich hinzufügen/ }).click();
  for (const box of ['Erstattungsstaffel', 'Summengrenzen', 'Aufbaujahre (Zahnstaffel)']) {
    await page.getByRole('checkbox', { name: box }).click();
  }
  await page.getByRole('button', { name: /Jahr hinzufügen/ }).click();
  await page.getByRole('button', { name: /Grenze hinzufügen/ }).click();
  await expect(page.getByRole('columnheader', { name: 'Bis (€)' })).toBeVisible();
}

/** Enough of a file for the picker; {@link stubScan} replaces what is read from it. */
const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * On a page with the scanner: makes every scan recognise `text`, through the dev-only
 * hook of `scan-ocr.ts`. It bypasses the headless-incompatible image codec and the
 * model-downloading OCR binding, while capture, parsing, review and save run for real.
 */
export async function stubScan(page: Page, text: string): Promise<void> {
  type Hook = { __selbstbehaltStubScan?: (text: string) => void };
  await page.waitForFunction(() => !!(window as unknown as Hook).__selbstbehaltStubScan);
  await page.evaluate((t) => (window as unknown as Hook).__selbstbehaltStubScan!(t), text);
}

/** Picks a picture of an invoice in the scanner's file dialog. */
export async function uploadInvoice(page: Page): Promise<void> {
  await page.getByLabel('Rechnungsdateien (Bilder oder PDFs)').setInputFiles({
    name: 'rechnung.png',
    mimeType: 'image/png',
    buffer: PNG_1x1,
  });
}

/** The Rechnungskopf as text, which a scan leaves behind; its pencil opens the fields. */
export function headerOf(page: Page): Locator {
  return page.getByRole('button', { name: 'Rechnungsangaben ändern' }).locator('..');
}

/** Browser contexts for a phone; add {@link mockCamera} for the camera itself. */
export const PHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
};

/**
 * Gives the page a camera that films a drawn sheet, `readable` or washed out, see
 * {@link pointCameraAt}. Call it before the first navigation. With `ios` the browser
 * looks like the one of an iPhone, which has `ImageCapture` too.
 */
export async function mockCamera(page: Page, { ios = false } = {}): Promise<void> {
  await page.addInitScript((isIos) => {
    const scope = window as unknown as { __sheet: string; ImageCapture: unknown };
    scope.__sheet = 'readable';
    // The still photo itself fails, so the app falls back to the frames of the canvas.
    scope.ImageCapture = class {
      takePhoto = () => Promise.reject(new Error('no still'));
    };
    if (isIos) {
      const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
      CSS.supports = (...args: string[]) =>
        args[0] === '-webkit-touch-callout' || supports(...args);
    }
    const media = {
      async getUserMedia() {
        const canvas = Object.assign(document.createElement('canvas'), { width: 540, height: 960 });
        const context = canvas.getContext('2d')!;
        const draw = () => {
          context.fillStyle = scope.__sheet === 'readable' ? '#ddd' : '#888';
          context.fillRect(0, 0, canvas.width, canvas.height);
          if (scope.__sheet === 'readable') {
            context.fillStyle = '#111';
            for (let y = 60; y < 900; y += 40) {
              for (let x = 40; x < 500; x += 24) context.fillRect(x, y, 14, 18);
            }
          }
        };
        draw();
        setInterval(draw, 50);
        return canvas.captureStream(20);
      },
    };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });
  }, ios);
}

/** Changes what {@link mockCamera} films. */
export async function pointCameraAt(page: Page, sheet: 'readable' | 'washed-out'): Promise<void> {
  await page.evaluate((s) => {
    (window as unknown as { __sheet: string }).__sheet = s;
  }, sheet);
  await expect(
    page.getByText(sheet === 'readable' ? /jetzt auslösen|Weiter auslösen/ : /kontrastarm/),
  ).toBeVisible();
}

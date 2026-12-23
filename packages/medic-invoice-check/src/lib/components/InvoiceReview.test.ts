// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The recognition pipeline is stubbed, so a scan can be driven end-to-end.
vi.mock('../ocr/scan-ocr', () => {
  // A sharp, well-exposed 4×4 checkerboard. The capture-quality gate (#279) is
  // deliberately left unmocked here so these scans exercise the real path, and
  // it would — rightly — stop a blank placeholder frame before recognition.
  const bytes: number[] = [];
  for (let i = 0; i < 16; i++) {
    const luma = ((i % 4) + Math.floor(i / 4)) % 2 === 0 ? 60 : 200;
    bytes.push(luma, luma, luma, 255);
  }
  return {
    loadAllInvoicePages: vi.fn(async () => [
      {
        kind: 'image',
        image: imageData(4, 4, bytes),
      },
    ]),
    recognizeInvoiceImage: vi.fn(async () => []),
    disposeScanOcr: vi.fn(),
  };
});

vi.mock('@selbstbehalt/fee-rules', async (importOriginal) => ({
  // The amount check is pure arithmetic and runs for real.
  ...(await importOriginal<typeof import('@selbstbehalt/fee-rules')>()),
  loadFeeTable: vi.fn(async () => ({ entries: [] })),
  loadFeeIndex: vi.fn(async () => new Map()),
  lookupFeeEntry: vi.fn(),
  detectProviderType: vi.fn(),
  lookupPosition: vi.fn(),
  parseInvoice: vi.fn(),
  validatePositions: vi.fn(),
}));

import InvoiceReviewTestHarness from './InvoiceReviewTestHarness.svelte';
import type { ReviewPositionRow } from './invoice-review-types';
import {
  detectProviderType,
  lookupFeeEntry,
  lookupPosition,
  parseInvoice,
  validatePositions,
  type FeeEntry,
  type ParsedInvoice,
  type ParsedPosition,
} from '@selbstbehalt/fee-rules';
import { loadAllInvoicePages, recognizeInvoiceImage } from '../ocr/scan-ocr';
import { imageData, ocrLine } from '../test-utils/images';

const VALID = { isValid: true, flags: [], feeSchedule: 'GOÄ' } as unknown as ParsedPosition;

beforeEach(() => {
  vi.clearAllMocks();
  // A PDF with a text layer leaves the lines queued for the recognition behind.
  vi.mocked(recognizeInvoiceImage).mockReset();
  withRoom(false);
  vi.mocked(lookupFeeEntry).mockResolvedValue(undefined);
  vi.mocked(detectProviderType).mockReturnValue('arzt');
  vi.mocked(lookupPosition).mockReturnValue(VALID);
  vi.mocked(parseInvoice).mockReturnValue(parsedInvoice({}));
  // As if no whole-invoice violation applied, like the real function's fast path.
  vi.mocked(validatePositions).mockImplementation((positions) => ({ positions, violations: [] }));
});

const SAMPLE_POSITION: ReviewPositionRow = {
  goae_number: '1',
  goae_category: 'GOÄ',
  quantity: 1,
  treatment_date: '2025-03-14',
  description: 'Beratung',
  multiplier: 2.3,
  base_amount: 4.66,
  charged_amount: 10.72,
  is_valid: true,
  flag_reason: null,
  confidence: 1,
  benefit_category: null,
};

/** An invoice as the parser reports it; a printed total alone makes it worth a review. */
function parsedInvoice(parts: Partial<ParsedInvoice>): ParsedInvoice {
  return {
    invoiceDate: '2026-06-01',
    paymentDueDate: null,
    invoiceNumber: null,
    providerName: 'Praxis Muster',
    printedTotal: 107.4,
    positions: [],
    violations: [],
    ...parts,
  } as ParsedInvoice;
}

function parsedPosition(chargedAmount: number, parts: Partial<ParsedPosition> = {}) {
  return {
    ziffer: '1',
    feeSchedule: 'GOÄ',
    quantity: 1,
    treatmentDate: '2026-06-01',
    description: 'Beratung',
    multiplier: 1,
    baseAmount: chargedAmount,
    chargedAmount,
    isValid: true,
    flags: [],
    ...parts,
  } as unknown as ParsedPosition;
}

const flagged = (reason: string) =>
  ({
    isValid: false,
    flags: [{ code: 'constraint_violation', reason }],
  }) as unknown as Partial<ParsedPosition>;

const TOO_HIGH = 'Steigerungsfaktor 3,5 überschreitet den Regelhöchstsatz 2,3 (§5 GOÄ).';

/** A phone, or a screen with room for the positions that pass. */
function withRoom(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches } as MediaQueryList);
}

const SAMPLE_OCR_TEXT = 'Praxis Dr. med. Mustermann\n1  Beratung  2,3  10,72';

const fileInput = () => screen.queryByLabelText('Rechnungsdateien (Bilder oder PDFs)');
const totalInput = () => screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const positionButton = (n: number) => button(new RegExp(`Position ${n} ändern$`));

/** Reads an invoice from a picture; `lines` are the recognised text lines. */
async function scan(
  parts: Partial<ParsedInvoice>,
  { lines = ['Zeile 1'], confidence = 1, host = {} } = {},
): Promise<UserEvent> {
  vi.mocked(parseInvoice).mockReturnValueOnce(parsedInvoice(parts));
  render(InvoiceReviewTestHarness, { props: { mode: 'create', ...host } });
  return rescan(lines, confidence);
}

async function rescan(lines = ['Zeile 1'], confidence = 1): Promise<UserEvent> {
  const user = userEvent.setup();
  vi.mocked(recognizeInvoiceImage).mockResolvedValueOnce(
    lines.map((text) => ocrLine(text, [], confidence)),
  );
  await user.upload(fileInput()!, new File(['x'], 'rechnung.png', { type: 'image/png' }));
  await waitFor(() => expect(screen.queryByText('Text wird erkannt …')).not.toBeInTheDocument());
  return user;
}

/** The dialog of one position, which has all its fields. */
async function openPosition(user: UserEvent, n: number) {
  await user.click(positionButton(n));
  return within(await screen.findByRole('dialog'));
}

async function closeDialog(user: UserEvent) {
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

async function removePosition(user: UserEvent, n: number) {
  const dialog = await openPosition(user, n);
  await user.click(dialog.getByRole('button', { name: 'Löschen' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

async function retype(user: UserEvent, field: HTMLElement, value: string) {
  await user.clear(field);
  await user.type(field, value);
}

/**
 * Picks an option of a bits-ui Select. jsdom reports no geometry, so role queries do not
 * find the option; its `data-value` does. Waits for the scroll lock of the list to lift.
 */
async function pick(user: UserEvent, trigger: HTMLElement, value: string) {
  await user.click(trigger);
  await user.click(document.querySelector<HTMLElement>(`[data-value="${value}"]`)!);
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
}

/** Real timers only — waits past the 400ms auto-revalidation debounce so a
 *  negative assertion (e.g. "lookupPosition was NOT called") is meaningful. */
async function waitPastDebounce() {
  await new Promise((r) => setTimeout(r, 500));
}

describe('InvoiceReview — capturing', () => {
  it('starts with the capture alone and goes on to the form by hand', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });
    expect(fileInput()).toBeInTheDocument();
    expect(screen.queryByLabelText(/Rechnungsdatum/)).not.toBeInTheDocument();
    // The host's fields and buttons wait, too: there is nothing to save yet.
    expect(queryButton('Speichern')).not.toBeInTheDocument();

    await user.click(button('Von Hand eintragen'));

    expect(fileInput()).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Von Hand eintragen' })).toHaveFocus();
    expect(screen.getByLabelText(/Rechnungsdatum/)).toBeInTheDocument();
    expect(screen.getByText(/Noch keine Positionen/)).toBeInTheDocument();
    expect(button('Speichern')).toBeInTheDocument();
    expect(queryButton('Positionen neu einlesen')).not.toBeInTheDocument();
  });

  it('returns from a second capture without losing the form', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });
    await user.click(button('Von Hand eintragen'));
    await user.type(screen.getByLabelText(/Leistungserbringer/), 'Praxis Muster');

    await user.click(button('Rechnung aufnehmen'));
    await user.click(button('Zurück zur Rechnung'));

    expect(screen.getByLabelText(/Leistungserbringer/)).toHaveValue('Praxis Muster');
  });

  it('scans a shared file at once, and only once (issue #158)', async () => {
    const user = userEvent.setup();
    const sharedFile = new File(['x'], 'geteilte-rechnung.pdf', { type: 'application/pdf' });
    render(InvoiceReviewTestHarness, { props: { mode: 'create', sharedFile } });
    const again = await screen.findByRole('button', { name: 'Neu aufnehmen' });
    expect(loadAllInvoicePages).toHaveBeenCalledOnce();

    await user.click(again);
    expect(fileInput()).toBeInTheDocument();
    expect(loadAllInvoicePages).toHaveBeenCalledOnce();
  });

  it('stays at the capture when hardly anything was read', async () => {
    const user = await scan({ printedTotal: null });

    expect(screen.getByRole('heading', { name: 'Die Rechnung ist kaum lesbar' })).toHaveFocus();
    expect(
      screen.getByText(/Erkannt sind nur die Praxis und das Datum, weder Positionen noch/),
    ).toBeInTheDocument();
    expect(fileInput()).toBeInTheDocument();
    expect(queryButton('Speichern')).not.toBeInTheDocument();

    // By hand it goes on with the little that was read.
    await user.click(button('Von Hand eintragen'));
    expect(screen.getByLabelText(/Leistungserbringer/)).toHaveValue('Praxis Muster');
    expect(screen.getByText('Nicht erkannt: Rechnungsbetrag. Bitte ergänzen.')).toBeInTheDocument();
  });

  it('gives no advice on photographing for a PDF read from its text layer', async () => {
    vi.mocked(loadAllInvoicePages).mockResolvedValueOnce([
      { kind: 'text', lines: [ocrLine('Anschreiben')] },
    ]);
    await scan({ printedTotal: null });
    expect(
      screen.getByRole('heading', { name: 'In dem PDF ist keine Rechnung zu erkennen' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Tageslicht/)).not.toBeInTheDocument();
  });

  it('keeps what is in the form when a second capture is unreadable', async () => {
    const user = await scan({ providerName: 'Praxis Eins' });
    await user.click(button('Neu aufnehmen'));
    vi.mocked(parseInvoice).mockReturnValueOnce(
      parsedInvoice({ providerName: 'Praxis Zwei', printedTotal: null }),
    );
    await rescan();
    expect(screen.getByText('Die Rechnung ist kaum lesbar')).toBeInTheDocument();

    await user.click(button('Zurück zur Rechnung'));
    expect(screen.getByText('Praxis Eins')).toBeInTheDocument();

    // The notice belonged to that capture.
    await user.click(button('Neu aufnehmen'));
    expect(screen.queryByText('Die Rechnung ist kaum lesbar')).not.toBeInTheDocument();
  });
});

describe('InvoiceReview — after a scan', () => {
  it('answers first and keeps what passes to one line', async () => {
    const user = await scan({
      printedTotal: 107.4,
      positions: [parsedPosition(80), parsedPosition(27.4, { description: 'Untersuchung' })],
    });

    expect(screen.getByRole('heading', { name: '2 Positionen passen' })).toHaveFocus();
    expect(
      screen.getByText('Die Summe stimmt mit dem Rechnungsbetrag überein.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Untersuchung')).not.toBeVisible();

    await user.click(button(/^2 Positionen/));
    expect(positionButton(2)).toHaveTextContent('Untersuchung');
  });

  it('puts the positions that need a look on top, with reason and read text', async () => {
    const lines = ['Beratung 80,00', '75 Krankheitsbericht 3,5 27,40'];
    await scan(
      {
        positions: [
          parsedPosition(80, { sourceLineIndex: 0 }),
          parsedPosition(27.4, { sourceLineIndex: 1, ...flagged(TOO_HIGH) }),
        ],
      },
      { lines },
    );

    expect(screen.getByText('1 von 2 Positionen fällt auf')).toBeInTheDocument();
    expect(screen.getByText('Die andere passt.')).toBeInTheDocument();
    expect(screen.getByText(TOO_HIGH).closest('li')).toHaveTextContent(
      'Gelesen: 75 Krankheitsbericht 3,5 27,40',
    );
    expect(button(/1 weitere Position passt/)).toHaveAttribute('aria-expanded', 'false');
  });

  it('asks to compare an uncertainly read position, until the user confirms it', async () => {
    // One poor line among good ones, so the page as a whole counts as readable.
    vi.mocked(recognizeInvoiceImage).mockResolvedValueOnce(
      [0.5, 1, 1, 1].map((confidence, i) => ocrLine(`Zeile ${i}`, [], confidence)),
    );
    vi.mocked(parseInvoice).mockReturnValueOnce(
      parsedInvoice({ positions: [parsedPosition(107.4, { sourceLineIndex: 0 })] }),
    );
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });
    await user.upload(fileInput()!, new File(['x'], 'rechnung.png', { type: 'image/png' }));

    expect(await screen.findByText('Die Position fällt auf')).toBeInTheDocument();
    expect(
      screen.getByText('Unsicher gelesen. Bitte mit der Rechnung vergleichen.'),
    ).toBeInTheDocument();

    await user.click(button('Stimmt so'));
    expect(screen.getByText('Die Position passt')).toBeInTheDocument();
    // The button is gone with its row, so the focus goes to the list.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Positionen' })).toHaveFocus());
  });

  it('shows the passing positions right away where there is room', async () => {
    withRoom(true);
    await scan({ positions: [parsedPosition(107.4)] });
    expect(button(/^1 Position/)).toHaveAttribute('aria-expanded', 'true');
    expect(positionButton(1)).toBeVisible();
  });

  it('opens everything when the page as a whole was hard to read', async () => {
    await scan({ positions: [parsedPosition(107.4)] }, { confidence: 0.4 });
    expect(screen.getByText('Bitte alles prüfen')).toBeInTheDocument();
    expect(button(/^1 Position/)).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows a position in the photo', async () => {
    const user = await scan({
      positions: [parsedPosition(107.4, { sourceLineIndex: 0, ...flagged(TOO_HIGH) })],
    });
    const photo = button('Gescannte Vorlage, 1 Seite');
    expect(photo).toHaveAttribute('aria-expanded', 'false');

    await user.click(button('Im Foto zeigen'));
    expect(photo).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows the header as text and opens its fields on request', async () => {
    const user = await scan({
      invoiceNumber: 'R-42',
      paymentDueDate: '2026-06-15',
      positions: [parsedPosition(107.4)],
    });
    expect(screen.getByText('Praxis Muster')).toBeInTheDocument();
    expect(
      screen.getByText('Arzt · Rechnung vom 01.06.2026 · zahlbar bis 15.06.2026 · Nr. R-42'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Rechnungsdatum/)).not.toBeInTheDocument();

    await user.click(button('Rechnungsangaben ändern'));
    expect(screen.getByRole('heading', { name: 'Rechnung' })).toHaveFocus();
    await retype(user, screen.getByLabelText(/Leistungserbringer/), 'Praxis Beispiel');
    await user.click(button('Fertig'));

    expect(screen.getByText('Praxis Beispiel')).toBeInTheDocument();
    expect(button('Rechnungsangaben ändern')).toHaveFocus();
  });

  it('asks for a date that was not read instead of passing off the prefilled one', async () => {
    const user = await scan(
      { invoiceDate: null, positions: [parsedPosition(107.4)] },
      { host: { initialInvoiceDate: '2026-12-01' } },
    );
    expect(screen.getByText('Nicht erkannt: Rechnungsdatum. Bitte ergänzen.')).toBeInTheDocument();
    const date = screen.getByLabelText(/Rechnungsdatum/);
    expect(date).toHaveValue('');
    expect(screen.getByLabelText('Zahlungsziel')).toHaveValue('');
    expect(queryButton('Fertig')).not.toBeInTheDocument();

    await user.type(date, '2026-06-01');
    await waitFor(() => expect(screen.getByLabelText('Zahlungsziel')).toHaveValue('2026-07-01'));
    await user.click(button('Fertig'));
    expect(screen.getByText(/Rechnung vom 01.06.2026/)).toBeInTheDocument();
  });

  it("keeps each position's own detected schedule instead of the invoice's primary one (issue #249)", async () => {
    // A Kieferorthopäde invoice (primary schedule GOZ) with one Ä-prefixed GOÄ position.
    vi.mocked(detectProviderType).mockReturnValueOnce('kieferorthopaede');
    const user = await scan({
      positions: [
        parsedPosition(51.18, { ziffer: '6070', feeSchedule: 'GOZ' }),
        parsedPosition(10.72, { ziffer: 'Ä1', feeSchedule: 'GOÄ' }),
      ],
    });
    await user.click(button(/^2 Positionen/));
    for (const [n, schedule] of [
      [1, 'GOZ'],
      [2, 'GOÄ'],
    ] as const) {
      const dialog = await openPosition(user, n);
      await user.click(dialog.getByRole('button', { name: /^Datum, Beschreibung/ }));
      expect(dialog.getByLabelText('Kategorie')).toHaveTextContent(schedule);
      await closeDialog(user);
    }
  });
});

describe('InvoiceReview — Zahlungsziel (issue #288)', () => {
  /** The Zahlungsziel date input. */
  const dueInput = () => document.getElementById('field-due-date') as HTMLInputElement;

  it('prefills the Zahlungsziel 30 days after the Rechnungsdatum', async () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialInvoiceDate: '2026-06-01' },
    });
    await waitFor(() => expect(dueInput().value).toBe('2026-07-01'));
    expect(screen.getByText('Standard: 30 Tage nach Rechnungsdatum')).toBeInTheDocument();
  });

  it('honours a custom default payment term', async () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialInvoiceDate: '2026-06-01', paymentTermDays: 14 },
    });
    await waitFor(() => expect(dueInput().value).toBe('2026-06-15'));
    expect(screen.getByText('Standard: 14 Tage nach Rechnungsdatum')).toBeInTheDocument();
  });

  it('follows a corrected Rechnungsdatum while untouched', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialInvoiceDate: '2026-06-01' },
    });
    await waitFor(() => expect(dueInput().value).toBe('2026-07-01'));

    const dateInput = document.getElementById('field-date') as HTMLInputElement;
    await user.clear(dateInput);
    await user.type(dateInput, '2026-06-10');

    await waitFor(() => expect(dueInput().value).toBe('2026-07-10'));
  });

  it('stops following the Rechnungsdatum once edited by hand', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialInvoiceDate: '2026-06-01' },
    });
    await waitFor(() => expect(dueInput().value).toBe('2026-07-01'));

    await user.clear(dueInput());
    await user.type(dueInput(), '2026-06-20');
    await waitFor(() => expect(screen.getByText('Laut Rechnung')).toBeInTheDocument());

    const dateInput = document.getElementById('field-date') as HTMLInputElement;
    await user.clear(dateInput);
    await user.type(dateInput, '2026-06-10');

    await waitPastDebounce();
    expect(dueInput().value).toBe('2026-06-20');
  });

  it('keeps a stored Zahlungsziel in edit mode', async () => {
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialInvoiceDate: '2026-06-01',
        initialPaymentDueDate: '2026-06-15',
      },
    });
    await waitPastDebounce();
    expect(dueInput().value).toBe('2026-06-15');
    expect(screen.getByText('Laut Rechnung')).toBeInTheDocument();
  });

  it('takes the Zahlungsziel detected by the parser on a scan', async () => {
    const user = await scan({ paymentDueDate: '2026-06-15' });
    await user.click(button('Rechnungsangaben ändern'));
    expect(dueInput().value).toBe('2026-06-15');
    expect(dueInput().parentElement).toHaveTextContent('Laut Rechnung');
  });

  it('falls back to the default term when the scan finds no Zahlungsziel', async () => {
    await scan({ paymentDueDate: null });
    await waitFor(() => expect(screen.getByText(/zahlbar bis 01.07.2026/)).toBeInTheDocument());
  });

  it('is folded away with the Rechnungsnummer when entering by hand', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });
    await user.click(button('Von Hand eintragen'));
    expect(screen.getByLabelText('Rechnungsnummer')).not.toBeVisible();

    await user.click(button('Rechnungsnummer und Zahlungsziel'));
    expect(screen.getByLabelText('Rechnungsnummer')).toBeVisible();
    expect(screen.getByLabelText('Zahlungsziel')).toBeVisible();
  });
});

describe('InvoiceReview — printed total against the sum of the positions', () => {
  /** Re-reads an invoice with the given line amounts and printed total. */
  async function reread(amounts: number[], printedTotal: number | null) {
    const user = userEvent.setup();
    vi.mocked(parseInvoice).mockReturnValueOnce(
      parsedInvoice({ positions: amounts.map((amount) => parsedPosition(amount)), printedTotal }),
    );
    render(InvoiceReviewTestHarness, { props: { mode: 'edit', reparseOcrRaw: SAMPLE_OCR_TEXT } });
    await user.click(button('Positionen neu einlesen'));
    await waitFor(() => expect(positionButton(amounts.length)).toBeInTheDocument());
    return user;
  }

  it('says nothing when both agree', async () => {
    await reread([80, 27.4], 107.4);
    expect(totalInput()).toHaveValue(107.4);
    expect(screen.getByText('Laut Rechnung')).toBeInTheDocument();
    expect(screen.queryByText(/Es fehlen|zu viel/)).not.toBeInTheDocument();
  });

  it('falls back to the sum when the invoice prints no total', async () => {
    await reread([80, 27.4], null);
    expect(totalInput()).toHaveValue(107.4);
    expect(screen.getByText('Summe der Positionen')).toBeInTheDocument();
  });

  it('keeps the printed total and names the missing amount', async () => {
    const user = await reread([80, 15.47], 107.4);
    expect(totalInput()).toHaveValue(107.4);
    expect(screen.getByText(/Es fehlen 11,93.€/)).toBeInTheDocument();

    await user.click(button('Position hinzufügen'));
    const dialog = within(await screen.findByRole('dialog'));
    await retype(user, dialog.getByLabelText('Betrag (€)'), '11.93');
    await user.click(dialog.getByRole('button', { name: 'Hinzufügen' }));

    expect(totalInput()).toHaveValue(107.4);
    await waitFor(() => expect(screen.queryByText(/Es fehlen/)).not.toBeInTheDocument());
  });

  it('names the surplus and can adopt the sum instead', async () => {
    const user = await reread([80, 32.4], 107.4);
    expect(screen.getByText(/Die Positionen ergeben 5,00.€ zu viel/)).toBeInTheDocument();

    await user.click(button('Summe übernehmen'));
    expect(totalInput()).toHaveValue(112.4);
    expect(screen.queryByText(/zu viel/)).not.toBeInTheDocument();
    // The total follows the positions again.
    await removePosition(user, 1);
    expect(totalInput()).toHaveValue(32.4);
  });

  it('takes the printed total from a scan', async () => {
    await scan({ printedTotal: 107.4 });
    expect(screen.getByText(/^107,40.€$/)).toBeInTheDocument();
    expect(screen.getByText('Keine Positionen erkannt')).toBeInTheDocument();
  });

  it('compares a typed total, and drops it again once the field is emptied', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }, { ...SAMPLE_POSITION }],
        initialTotalAmount: 21.44,
      },
    });
    expect(screen.getByText('Summe der Positionen')).toBeInTheDocument();

    await user.clear(totalInput());
    await user.type(totalInput(), '30');
    expect(screen.getByText(/Es fehlen 8,56.€/)).toBeInTheDocument();

    await user.clear(totalInput());
    expect(screen.queryByText(/Es fehlen/)).not.toBeInTheDocument();
    await removePosition(user, 1);
    expect(totalInput()).toHaveValue(10.72);
  });

  it('shows the gap of a stored invoice whose total deviates from its positions', () => {
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }],
        initialTotalAmount: 20,
      },
    });
    expect(screen.getByText(/Es fehlen 9,28.€/)).toBeInTheDocument();
  });
});

describe('InvoiceReview — edit mode', () => {
  function edit(host: Record<string, unknown> = {}) {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }], ...host },
    });
    return userEvent.setup();
  }

  it('shows the filled form without the capture', () => {
    edit({ initialProviderName: 'Dr. Mustermann', initialInvoiceNumber: 'R-2025-042' });
    expect(fileInput()).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Leistungserbringer/)).toHaveValue('Dr. Mustermann');
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('R-2025-042');
    expect(positionButton(1)).toHaveTextContent('Beratung');
    expect(queryButton('Positionen neu einlesen')).not.toBeInTheDocument();
  });

  it('validates by itself, and again when Ziffer, Faktor, Anzahl or Betrag change', async () => {
    const user = edit();
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    const dialog = await openPosition(user, 1);

    for (const [field, value, expected] of [
      ['Ziffer', '5', { ziffer: '5' }],
      ['Faktor', '1.8', { multiplier: 1.8 }],
      ['Anzahl', '3', { quantity: 3 }],
      ['Betrag (€)', '15', { chargedAmount: 15 }],
    ] as const) {
      await retype(user, dialog.getByLabelText(field), value);
      await waitFor(() =>
        expect(lookupPosition).toHaveBeenLastCalledWith(
          expect.objectContaining(expected),
          expect.anything(),
          expect.anything(),
        ),
      );
    }
  });

  it('does not validate again when an unrelated field like Beschreibung changes', async () => {
    const user = edit();
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    const dialog = await openPosition(user, 1);
    await user.click(dialog.getByRole('button', { name: /^Datum, Beschreibung/ }));
    await user.type(dialog.getByLabelText('Beschreibung'), ' zusätzlich');

    await waitPastDebounce();
    expect(lookupPosition).toHaveBeenCalledOnce();
  });

  it('shows a whole-invoice violation on every position it involves, until it is solved', async () => {
    const reason = 'Die Ziffern 605 und 612 sind nicht nebeneinander berechnungsfähig.';
    vi.mocked(validatePositions).mockImplementation((positions) => ({
      positions:
        positions.length === 2
          ? positions.map((p) => ({ ...p, ...flagged(reason) }) as ParsedPosition)
          : positions,
      violations: [],
    }));
    const user = edit({
      initialPositions: ['605', '612'].map((goae_number) => ({ ...SAMPLE_POSITION, goae_number })),
    });
    await waitFor(() => expect(screen.getAllByText(reason)).toHaveLength(2));

    await removePosition(user, 1);
    await waitFor(() => expect(screen.queryByText(reason)).not.toBeInTheDocument());
    expect(positionButton(1)).toHaveTextContent('612');
  });

  it('says so when the validation fails', async () => {
    vi.mocked(lookupPosition).mockImplementation(() => {
      throw new Error('Tabelle fehlt');
    });
    edit();
    expect(await screen.findByText('Tabelle fehlt')).toBeInTheDocument();
  });

  it('reads the positions anew from the stored text', async () => {
    const user = edit({ reparseOcrRaw: SAMPLE_OCR_TEXT });
    vi.mocked(parseInvoice).mockReturnValueOnce(
      parsedInvoice({ positions: [parsedPosition(80, { description: 'Neu gelesen' })] }),
    );
    await user.click(button('Positionen neu einlesen'));
    await waitFor(() => expect(positionButton(1)).toHaveTextContent('Neu gelesen'));

    vi.mocked(parseInvoice).mockImplementationOnce(() => {
      throw new Error('Text nicht lesbar');
    });
    await user.click(button('Positionen neu einlesen'));
    expect(await screen.findByText('Text nicht lesbar')).toBeInTheDocument();
  });

  it('offers the calculated amount on a flagged position whose Betrag deviates', async () => {
    vi.mocked(lookupPosition).mockReturnValueOnce({
      ...VALID,
      ...flagged('Betrag passt nicht zur Ziffer.'),
    } as ParsedPosition);
    const user = edit({
      initialPositions: [{ ...SAMPLE_POSITION, base_amount: 5.83, charged_amount: 18.41 }],
      initialTotalAmount: 18.41,
    });

    await user.click(await screen.findByRole('button', { name: /13,41.€ übernehmen/ }));

    expect(totalInput()).toHaveValue(13.41);
    await waitFor(() =>
      expect(screen.queryByText('Betrag passt nicht zur Ziffer.')).not.toBeInTheDocument(),
    );
    expect(queryButton(/13,41.€ übernehmen/)).not.toBeInTheDocument();
  });
});

describe('InvoiceReview — the dialog of a position', () => {
  function edit(position: Partial<ReviewPositionRow> = {}, host: Record<string, unknown> = {}) {
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION, ...position }],
        initialTotalAmount: position.charged_amount ?? SAMPLE_POSITION.charged_amount,
        ...host,
      },
    });
    return userEvent.setup();
  }
  const more = (dialog: ReturnType<typeof within>) =>
    dialog.getByRole('button', { name: /^Datum, Beschreibung/ });

  it('recalculates Betrag and Rechnungsbetrag, and applies the change', async () => {
    const user = edit({ quantity: 2, charged_amount: 21.44 });
    const dialog = await openPosition(user, 1);
    await retype(user, dialog.getByLabelText('Faktor'), '3');
    // base_amount (4.66) × multiplier (3) × quantity (2) = 27.96
    expect(dialog.getByLabelText('Betrag (€)')).toHaveValue(27.96);

    await user.click(dialog.getByRole('button', { name: 'Übernehmen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(positionButton(1)).toHaveTextContent(/4,66.€ × 3,00 × 2/);
    expect(totalInput()).toHaveValue(27.96);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Positionen' })).toHaveFocus());
  });

  it('puts everything back when it is closed without applying', async () => {
    const user = edit();
    const dialog = await openPosition(user, 1);
    await retype(user, dialog.getByLabelText('Betrag (€)'), '15');
    expect(totalInput()).toHaveValue(15);

    await closeDialog(user);
    expect(positionButton(1)).toHaveTextContent(/10,72.€/);
    expect(totalInput()).toHaveValue(10.72);
  });

  it('discards a new position that is not added', async () => {
    const user = edit();
    await user.click(button('Position hinzufügen'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Position hinzufügen' }));
    await waitFor(() => expect(dialog.getByLabelText('Ziffer')).toHaveFocus());
    expect(dialog.queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument();
    await retype(user, dialog.getByLabelText('Betrag (€)'), '15');

    await closeDialog(user);
    expect(screen.queryByText('Ohne Ziffer')).not.toBeInTheDocument();
    expect(totalInput()).toHaveValue(10.72);
  });

  it('does not complain about a new position before there is a Ziffer', async () => {
    const reason = 'Keine GOÄ-Ziffer erkannt.';
    vi.mocked(lookupPosition).mockReturnValue({ ...VALID, ...flagged(reason) } as ParsedPosition);
    const user = edit({}, { initialPositions: [] });
    await user.click(button('Position hinzufügen'));
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(lookupPosition).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(reason)).toBeInTheDocument());
    expect(dialog.queryByText(reason)).not.toBeInTheDocument();

    await user.type(dialog.getByLabelText('Ziffer'), '9999');
    expect(dialog.getByText(reason)).toBeInTheDocument();
  });

  it('shows the official entry of the Ziffer and takes over its Einfachsatz', async () => {
    vi.mocked(lookupFeeEntry).mockImplementation(async (_, code) =>
      code === '5'
        ? ({
            description: 'Symptombezogene Untersuchung',
            baseAmount: 4.66,
            maxMultiplier: 2.3,
            notes: ['Nicht neben Ziffer 6.'],
          } as unknown as FeeEntry)
        : undefined,
    );
    const user = edit({ base_amount: 10, charged_amount: 23 });
    const dialog = await openPosition(user, 1);
    expect(
      await dialog.findByText('GOÄ 1 steht nicht im Gebührenverzeichnis.'),
    ).toBeInTheDocument();

    await retype(user, dialog.getByLabelText('Ziffer'), '5');
    expect(await dialog.findByText('Symptombezogene Untersuchung')).toBeInTheDocument();
    expect(dialog.getByText(/einfach 4,66.€, höchstens 2,30-fach/)).toBeInTheDocument();
    expect(dialog.getByText('Nicht neben Ziffer 6.')).toBeInTheDocument();

    await user.tab();
    await waitFor(() => expect(dialog.getByLabelText('Betrag (€)')).toHaveValue(10.72));
  });

  it('offers the calculated Betrag', async () => {
    const user = edit({ charged_amount: 12 });
    const dialog = await openPosition(user, 1);
    await user.click(dialog.getByRole('button', { name: /10,72.€ übernehmen/ }));
    expect(dialog.getByLabelText('Betrag (€)')).toHaveValue(10.72);
  });

  it.each([
    ['Auslagenersatz', 'Auslagenersatz (§10 GOÄ)'],
    ['Arznei-/Hilfsmittel', 'Arznei-/Hilfsmittel'],
  ])('asks for Anzahl × Einzelpreis instead of a Ziffer for %s', async (value, label) => {
    const user = edit();
    // Let the initial mount's own auto-revalidation (still GOÄ) settle first.
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    const dialog = await openPosition(user, 1);
    await user.click(more(dialog));
    await pick(user, dialog.getByLabelText('Kategorie'), value);
    expect(dialog.getByLabelText('Kategorie')).toHaveTextContent(label);

    expect(dialog.queryByLabelText('Ziffer')).not.toBeInTheDocument();
    expect(dialog.queryByLabelText('Faktor')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Gesamt (€)')).toHaveAttribute('readonly');
    await retype(user, dialog.getByLabelText('Einzelpreis (€)'), '15');
    await retype(user, dialog.getByLabelText('Anzahl'), '2');
    expect(dialog.getByLabelText('Gesamt (€)')).toHaveValue(30);

    // There is no Ziffer to look up.
    await waitPastDebounce();
    expect(lookupPosition).toHaveBeenCalledOnce();
  });

  it.each([
    ['GOÄ', false],
    // A stored row keeps its schedule instead of showing a blank picker.
    ['GOT', true],
  ] as const)('offers GOT for a %s position: %s (issues #183/#224)', async (category, offered) => {
    const user = edit({ goae_category: category });
    const dialog = await openPosition(user, 1);
    await user.click(more(dialog));
    const picker = dialog.getByLabelText('Kategorie');
    expect(picker).toHaveTextContent(category);

    await user.click(picker);
    expect(document.querySelector('[data-value="GOZ"]')).toBeInTheDocument();
    expect(document.querySelector('[data-value="GOT"]') !== null).toBe(offered);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(picker).toHaveAttribute('aria-expanded', 'false'));
  });

  describe('Leistungsbereich (benefit_category)', () => {
    const LABEL = 'Leistungsbereich (Erstattung)';
    const RESET = 'Leistungsbereich automatisch bestimmen';

    async function openPicker(
      position: Partial<ReviewPositionRow> = {},
      host: Record<string, unknown> = {},
    ) {
      const user = edit(position, { showBenefitCategory: true, ...host });
      const dialog = await openPosition(user, 1);
      await user.click(more(dialog));
      return { user, dialog, picker: dialog.getByLabelText(LABEL) };
    }

    it('is left out by default (tariff-agnostic, e.g. GOÄ-Wächter demo)', async () => {
      const user = edit();
      const dialog = await openPosition(user, 1);
      await user.click(more(dialog));
      expect(dialog.queryByLabelText(LABEL)).not.toBeInTheDocument();
    });

    it('comes from the fee table', async () => {
      vi.mocked(lookupPosition).mockReturnValue({ ...VALID, benefitCategory: 'zahnbehandlung' });
      const { picker } = await openPicker({}, { initialProviderType: 'kieferorthopaede' });
      await waitFor(() => expect(picker).toHaveTextContent('Zahnbehandlung'));
    });

    it('falls back to the default of the Art', async () => {
      const { picker } = await openPicker({}, { initialProviderType: 'kieferorthopaede' });
      await waitFor(() => expect(picker).toHaveTextContent('Kieferorthopädie'));
    });

    it('keeps the choice of the user until it is reset', async () => {
      vi.mocked(lookupPosition).mockReturnValue({ ...VALID, benefitCategory: 'ambulant' });
      const { user, dialog, picker } = await openPicker();
      await pick(user, picker, 'zahnersatz');
      await retype(user, dialog.getByLabelText('Faktor'), '1.8');
      await waitPastDebounce();
      expect(picker).toHaveTextContent('Zahnersatz');

      await user.click(dialog.getByRole('button', { name: RESET }));
      await waitFor(() => expect(picker).toHaveTextContent('Ambulant'));
      expect(dialog.queryByRole('button', { name: RESET })).not.toBeInTheDocument();
    });

    it('is offered for a category without a fee schedule, too', async () => {
      // It alone decides the reimbursement there: a Sanitätshaus-Rechnung is booked as
      // `hilfsmittel` and comes out non-reimbursable under a tariff without that Baustein.
      const { user, dialog, picker } = await openPicker({
        goae_category: 'Arznei-/Hilfsmittel',
        goae_number: '',
        multiplier: 1,
        base_amount: 10.72,
      });
      await pick(user, picker, 'hilfsmittel');
      await user.click(dialog.getByRole('button', { name: RESET }));
      await waitFor(() => expect(picker).toHaveTextContent('automatisch'));
    });
  });
});

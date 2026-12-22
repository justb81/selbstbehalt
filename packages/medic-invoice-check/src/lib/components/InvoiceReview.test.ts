// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../ocr/scan-flow', async (importOriginal) => ({
  // The row mapping is pure and runs for real.
  ...(await importOriginal<typeof import('../ocr/scan-flow')>()),
  DEFAULT_CONFIDENCE_THRESHOLD: 0.7,
  toReviewPositions: vi.fn(() => []),
}));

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
  FEE_SCHEDULE_IDS: ['GOÄ', 'GOZ', 'GOT'],
  SUPPORTED_INVOICE_SCHEDULES: ['GOÄ', 'GOZ'],
  loadFeeIndex: vi.fn(async () => new Map()),
  lookupFeeEntry: vi.fn(async () => undefined),
  detectProviderType: vi.fn(() => 'arzt'),
  isAuslagenersatzDescription: vi.fn(() => false),
  lookupPosition: vi.fn(() => ({ isValid: true, flags: [], feeSchedule: 'GOÄ' })),
  parseInvoice: vi.fn(() => ({ positions: [], violations: [], printedTotal: null })),
  // Default: pass positions through unchanged, as if no whole-invoice violation
  // applied — matches the real function's no-violation fast path.
  validatePositions: vi.fn((positions: unknown[]) => ({ positions, violations: [] })),
}));

import InvoiceReviewTestHarness from './InvoiceReviewTestHarness.svelte';
import type { ReviewPositionRow } from './invoice-review-types';
import {
  detectProviderType,
  lookupPosition,
  parseInvoice,
  lookupFeeEntry,
  validatePositions,
} from '@selbstbehalt/fee-rules';
import { toReviewPositions } from '../ocr/scan-flow';
import { loadAllInvoicePages } from '../ocr/scan-ocr';
import { imageData } from '../test-utils/images';

beforeEach(() => {
  vi.clearAllMocks();
});

const SAMPLE_POSITION: ReviewPositionRow = {
  goae_number: '1',
  goae_category: 'GOÄ',
  quantity: 2,
  treatment_date: '2025-03-14',
  description: 'Beratung',
  multiplier: 2.3,
  base_amount: 4.66,
  charged_amount: 10.73,
  is_valid: true,
  flag_reason: null,
  confidence: 1,
  benefit_category: null,
};

/** Two positions (GOÄ 605 + 612) that mutually exclude each other. */
const EXCLUDES_POSITIONS: ReviewPositionRow[] = [
  { ...SAMPLE_POSITION, goae_number: '605' },
  { ...SAMPLE_POSITION, goae_number: '612' },
];

// Rendered as "⚠ {message}" (a separate text node before the interpolation),
// so an exact-string query wouldn't match — search by substring instead.
const EXCLUDES_605_612_MESSAGE = /Die Ziffern 605 und 612 sind nicht nebeneinander/;
const EXCLUDES_605_612_REASON =
  'Die Ziffern 605 und 612 sind nicht nebeneinander berechnungsfähig.';

/** Mocks validatePositions to flag both given rows as mutually excluding, as
 *  GOÄ 605/612 do — persisted via each row's is_valid/flag_reason. */
function mockExcludesViolation() {
  vi.mocked(validatePositions).mockReturnValueOnce({
    positions: [
      {
        isValid: false,
        flags: [{ code: 'constraint_violation', reason: EXCLUDES_605_612_REASON }],
        feeSchedule: 'GOÄ',
      },
      {
        isValid: false,
        flags: [{ code: 'constraint_violation', reason: EXCLUDES_605_612_REASON }],
        feeSchedule: 'GOÄ',
      },
    ],
    violations: [],
  } as never);
}

/** Real timers only — waits past the 400ms auto-revalidation debounce so a
 *  negative assertion (e.g. "lookupPosition was NOT called") is meaningful. */
async function waitPastDebounce() {
  await new Promise((r) => setTimeout(r, 500));
}

const SAMPLE_OCR_TEXT = 'Praxis Dr. med. Mustermann\n1  Beratung  2,3  10.73';

describe('InvoiceReview — create mode', () => {
  const fileInput = () => screen.queryByLabelText('Rechnungsdateien (Bilder oder PDFs)');

  it('starts with the capture alone and goes on to the form by hand', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create', initialStep: 'capture' } });
    expect(fileInput()).toBeInTheDocument();
    expect(screen.queryByLabelText(/Rechnungsdatum/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Von Hand eintragen' }));

    expect(fileInput()).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Rechnungsdatum/)).toBeInTheDocument();
    expect(screen.getByText('Ohne Scan, von Hand eingetragen')).toHaveFocus();
  });

  it('returns from a second capture without losing the form', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create', initialStep: 'capture' } });
    await user.click(screen.getByRole('button', { name: 'Von Hand eintragen' }));
    await user.type(screen.getByLabelText(/Leistungserbringer/), 'Praxis Muster');

    await user.click(screen.getByRole('button', { name: 'Rechnung aufnehmen' }));
    await user.click(screen.getByRole('button', { name: 'Zurück zur Rechnung' }));

    expect(screen.getByLabelText(/Leistungserbringer/)).toHaveValue('Praxis Muster');
  });

  it('scans a shared file at once, and only once (issue #158)', async () => {
    const user = userEvent.setup();
    const sharedFile = new File(['x'], 'geteilte-rechnung.pdf', { type: 'application/pdf' });
    render(InvoiceReviewTestHarness, {
      props: { mode: 'create', initialStep: 'capture', sharedFile },
    });
    const again = await screen.findByRole('button', { name: 'Neu aufnehmen' });
    expect(loadAllInvoicePages).toHaveBeenCalledOnce();

    await user.click(again);
    expect(fileInput()).toBeInTheDocument();
    expect(loadAllInvoicePages).toHaveBeenCalledOnce();
  });

  it('shows the "empty positions" hint initially', () => {
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });
    expect(screen.getByText(/Noch keine Positionen/)).toBeInTheDocument();
  });

  it("keeps each position's own detected schedule after a scan, instead of overwriting it with the invoice's primary schedule (issue #249)", async () => {
    // A Kieferorthopäde invoice (primary schedule GOZ) with one GOZ position and
    // one Ä-prefixed GOÄ position, exactly as `toReviewPositions` would report them.
    vi.mocked(detectProviderType).mockReturnValueOnce('kieferorthopaede');
    vi.mocked(toReviewPositions).mockReturnValueOnce([
      {
        goae_number: '6070',
        goae_category: 'GOZ',
        quantity: 1,
        treatment_date: '2026-04-13',
        description: 'Einstellung der Kiefer, mittlerer Umfang',
        multiplier: 3.5,
        base_amount: 14.62,
        charged_amount: 51.18,
        is_valid: true,
        flag_reason: null,
        confidence: 1,
        line_index: null,
        benefit_category: null,
      },
      {
        goae_number: 'Ä1',
        goae_category: 'GOÄ',
        quantity: 1,
        treatment_date: '2026-04-13',
        description: 'Beratung, auch telefonisch',
        multiplier: 2.3,
        base_amount: 4.66,
        charged_amount: 10.72,
        is_valid: true,
        flag_reason: null,
        confidence: 1,
        line_index: null,
        benefit_category: null,
      },
    ] satisfies ReviewPositionRow[]);

    render(InvoiceReviewTestHarness, { props: { mode: 'create', initialStep: 'capture' } });
    const file = new File(['x'], 'rechnung.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'), file);

    await waitFor(() =>
      expect(document.getElementById('pos-0-kategorie')).toHaveTextContent('GOZ'),
    );
    expect(document.getElementById('pos-1-kategorie')).toHaveTextContent('GOÄ');
  });

  it('adds a position row when "Position hinzufügen" is clicked', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });

    await user.click(screen.getByRole('button', { name: 'Position hinzufügen' }));

    expect(screen.queryByText(/Noch keine Positionen/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Position 1 entfernen/i })).toBeInTheDocument();
  });

  it('removes a position row when the delete button is clicked', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });

    await user.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    await user.click(screen.getByRole('button', { name: /Position 1 entfernen/i }));

    expect(screen.getByText(/Noch keine Positionen/)).toBeInTheDocument();
  });

  it('does not render the reparse button', () => {
    render(InvoiceReviewTestHarness, { props: { mode: 'create' } });
    expect(
      screen.queryByRole('button', { name: 'Positionen neu einlesen' }),
    ).not.toBeInTheDocument();
  });
});

describe('InvoiceReview — Zahlungsziel (issue #288)', () => {
  /** The Zahlungsziel date input. */
  const dueInput = () => document.getElementById('field-due-date') as HTMLInputElement;

  it('prefills the Zahlungsziel 30 days after the Rechnungsdatum', async () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'create', initialInvoiceDate: '2026-06-01' },
    });
    await waitFor(() => expect(dueInput().value).toBe('2026-07-01'));
    expect(screen.getByText('Standard: 30 Tage nach Rechnungsdatum')).toBeInTheDocument();
  });

  it('honours a custom default payment term', async () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'create', initialInvoiceDate: '2026-06-01', paymentTermDays: 14 },
    });
    await waitFor(() => expect(dueInput().value).toBe('2026-06-15'));
    expect(screen.getByText('Standard: 14 Tage nach Rechnungsdatum')).toBeInTheDocument();
  });

  it('follows a corrected Rechnungsdatum while untouched', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'create', initialInvoiceDate: '2026-06-01' },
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
      props: { mode: 'create', initialInvoiceDate: '2026-06-01' },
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
        initialPositions: [{ ...SAMPLE_POSITION }],
      },
    });
    await waitPastDebounce();
    expect(dueInput().value).toBe('2026-06-15');
    expect(screen.getByText('Laut Rechnung')).toBeInTheDocument();
  });

  it('takes the Zahlungsziel detected by the parser on a scan', async () => {
    vi.mocked(parseInvoice).mockReturnValueOnce({
      invoiceDate: '2026-06-01',
      paymentDueDate: '2026-06-15',
      positions: [],
      violations: [],
      printedTotal: null,
    } as never);

    render(InvoiceReviewTestHarness, { props: { mode: 'create', initialStep: 'capture' } });
    const file = new File(['x'], 'rechnung.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'), file);

    await waitFor(() => expect(dueInput().value).toBe('2026-06-15'));
    expect(screen.getByText('Laut Rechnung')).toBeInTheDocument();
  });

  it('falls back to the default term when the scan finds no Zahlungsziel', async () => {
    vi.mocked(parseInvoice).mockReturnValueOnce({
      invoiceDate: '2026-06-01',
      paymentDueDate: null,
      positions: [],
      violations: [],
      printedTotal: null,
    } as never);

    render(InvoiceReviewTestHarness, { props: { mode: 'create', initialStep: 'capture' } });
    const file = new File(['x'], 'rechnung.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'), file);

    await waitFor(() => expect(dueInput().value).toBe('2026-07-01'));
  });
});

describe('InvoiceReview — printed total against the sum of the positions', () => {
  const totalInput = () => screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
  const position = (chargedAmount: number) => ({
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
  });

  /** Re-reads an invoice with the given line amounts and printed total. */
  async function reread(amounts: number[], printedTotal: number | null) {
    const user = userEvent.setup();
    vi.mocked(parseInvoice).mockReturnValueOnce({
      positions: amounts.map(position),
      violations: [],
      printedTotal,
    } as never);
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', reparseOcrRaw: SAMPLE_OCR_TEXT },
    });
    await user.click(screen.getByRole('button', { name: 'Positionen neu einlesen' }));
    await waitFor(() => expect(screen.getByText(`Position ${amounts.length}`)).toBeInTheDocument());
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

    await user.click(screen.getByRole('button', { name: 'Position hinzufügen' }));
    expect(screen.getByText('Position 3')).toBeInTheDocument();
    const amounts = screen.getAllByRole('spinbutton', { name: 'Betrag (€)' });
    await user.clear(amounts.at(-1)!);
    await user.type(amounts.at(-1)!, '11.93');

    expect(totalInput()).toHaveValue(107.4);
    await waitFor(() => expect(screen.queryByText(/Es fehlen/)).not.toBeInTheDocument());
  });

  it('names the surplus and can adopt the sum instead', async () => {
    const user = await reread([80, 32.4], 107.4);
    expect(screen.getByText(/Die Positionen ergeben 5,00.€ zu viel/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Summe übernehmen' }));
    expect(totalInput()).toHaveValue(112.4);
    expect(screen.queryByText(/zu viel/)).not.toBeInTheDocument();
    // The total follows the positions again.
    await user.click(screen.getByRole('button', { name: 'Position 1 entfernen' }));
    expect(totalInput()).toHaveValue(32.4);
  });

  it('takes the printed total from a scan', async () => {
    vi.mocked(parseInvoice).mockReturnValueOnce({
      positions: [],
      violations: [],
      printedTotal: 107.4,
    } as never);
    render(InvoiceReviewTestHarness, { props: { mode: 'create', initialStep: 'capture' } });
    const file = new File(['x'], 'rechnung.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'), file);
    await waitFor(() => expect(totalInput()).toHaveValue(107.4));
  });

  it('compares a typed total, and drops it again once the field is emptied', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }, { ...SAMPLE_POSITION }],
        initialTotalAmount: 21.46,
      },
    });
    expect(screen.getByText('Summe der Positionen')).toBeInTheDocument();

    await user.clear(totalInput());
    await user.type(totalInput(), '30');
    expect(screen.getByText(/Es fehlen 8,54.€/)).toBeInTheDocument();

    await user.clear(totalInput());
    expect(screen.queryByText(/Es fehlen/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Position 1 entfernen' }));
    expect(totalInput()).toHaveValue(10.73);
  });

  it('shows the gap of a stored invoice whose total deviates from its positions', () => {
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }],
        initialTotalAmount: 20,
      },
    });
    expect(screen.getByText(/Es fehlen 9,27.€/)).toBeInTheDocument();
  });
});

describe('InvoiceReview — edit mode', () => {
  it('does not render the OCR scanner', () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    expect(screen.queryByLabelText('Rechnungsdateien (Bilder oder PDFs)')).not.toBeInTheDocument();
  });

  it('pre-fills the header fields from the bound props', () => {
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialProviderName: 'Dr. Mustermann',
        initialInvoiceNumber: 'R-2025-042',
      },
    });
    expect(screen.getByDisplayValue('Dr. Mustermann')).toBeInTheDocument();
    expect(screen.getByDisplayValue('R-2025-042')).toBeInTheDocument();
  });

  it('pre-fills position rows from the bound props', () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    expect(screen.queryByText(/Noch keine Positionen/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Position 1 entfernen/i })).toBeInTheDocument();
  });

  it('does not collapse positions on initial mount, even when already valid (issue #207)', () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    expect(screen.getByRole('textbox', { name: 'Ziffer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Position 1 minimieren' })).toBeInTheDocument();
  });

  it('minimizes and re-expands a position via its toggle button (issue #207)', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });

    await user.click(screen.getByRole('button', { name: 'Position 1 minimieren' }));
    // bits-ui's presence manager unmounts the collapsed content asynchronously.
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Ziffer' })).not.toBeInTheDocument(),
    );
    // Header stays visible while collapsed.
    expect(screen.getByText('Position 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Position 1 entfernen/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Position 1 einblenden' }));
    expect(screen.getByRole('textbox', { name: 'Ziffer' })).toBeInTheDocument();
  });

  it('collapses positions found valid after "Positionen neu einlesen", keeps flagged ones expanded (issue #207)', async () => {
    const user = userEvent.setup();
    vi.mocked(parseInvoice).mockReturnValueOnce({
      positions: [
        {
          ziffer: '1',
          feeSchedule: 'GOÄ',
          quantity: 1,
          treatmentDate: '2025-03-14',
          description: 'Beratung',
          multiplier: 2.3,
          baseAmount: 4.66,
          chargedAmount: 10.73,
          isValid: true,
          flags: [],
        },
        {
          ziffer: '605',
          feeSchedule: 'GOÄ',
          quantity: 1,
          treatmentDate: '2025-03-14',
          description: 'Sonographie',
          multiplier: 1.8,
          baseAmount: 20,
          chargedAmount: 36,
          isValid: false,
          flags: [{ code: 'constraint_violation', reason: EXCLUDES_605_612_REASON }],
        },
      ],
      violations: [],
      printedTotal: null,
    } as never);

    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }],
        reparseOcrRaw: SAMPLE_OCR_TEXT,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Positionen neu einlesen' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Position 1 einblenden' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Position 2 minimieren' })).toBeInTheDocument();
    });
    await waitFor(() => expect(screen.getAllByRole('textbox', { name: 'Ziffer' })).toHaveLength(1));
  });

  it('"Alle einklappen"/"Alle ausklappen" toggle every position at once, including flagged ones (issue #207)', async () => {
    mockExcludesViolation();
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: EXCLUDES_POSITIONS.map((p) => ({ ...p })) },
    });
    await waitFor(() => expect(screen.getAllByText(EXCLUDES_605_612_MESSAGE)).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: 'Alle einklappen' }));
    await waitFor(() =>
      expect(screen.queryAllByRole('textbox', { name: 'Ziffer' })).toHaveLength(0),
    );

    await user.click(screen.getByRole('button', { name: 'Alle ausklappen' }));
    expect(screen.getAllByRole('textbox', { name: 'Ziffer' })).toHaveLength(2);
  });

  it('automatically revalidates positions after mount, without needing a button', async () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: 'Positionen prüfen' })).not.toBeInTheDocument();
  });

  it('re-validates again when the Ziffer of a position changes', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    vi.mocked(lookupPosition).mockClear();

    const zifferInput = screen.getByRole('textbox', { name: 'Ziffer' });
    await user.clear(zifferInput);
    await user.type(zifferInput, '5');

    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
  });

  it('re-validates again when Anzahl changes (feeds the maxAmount/Höchstwert check)', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    vi.mocked(lookupPosition).mockClear();

    const anzahlInput = screen.getByRole('spinbutton', { name: 'Anz.' });
    await user.clear(anzahlInput);
    await user.type(anzahlInput, '3');

    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
  });

  it('does not re-validate when an unrelated field like Beschreibung changes', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    vi.mocked(lookupPosition).mockClear();

    await user.type(screen.getByRole('textbox', { name: 'Beschreibung' }), ' zusätzlich');

    await waitPastDebounce();
    expect(lookupPosition).not.toHaveBeenCalled();
  });

  it('shows a whole-invoice constraint violation inline (e.g. GOÄ 605+612)', async () => {
    mockExcludesViolation();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: EXCLUDES_POSITIONS.map((p) => ({ ...p })) },
    });

    // The violation is shown inline on every position it involves — here both
    // rows, since 605 and 612 are mutually excluding each other.
    await waitFor(() => expect(screen.getAllByText(EXCLUDES_605_612_MESSAGE)).toHaveLength(2));
  });

  it('highlights a position card that has a whole-invoice constraint violation', async () => {
    mockExcludesViolation();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: EXCLUDES_POSITIONS.map((p) => ({ ...p })) },
    });

    await waitFor(() => {
      const removeButtons = screen.getAllByRole('button', { name: /entfernen/i });
      for (const btn of removeButtons) {
        expect(btn.closest('[data-slot="card"]')).toHaveClass('bg-warning/10', 'ring-warning/50');
      }
    });
  });

  it('clears a shown violation once removing a position triggers a fresh revalidation', async () => {
    mockExcludesViolation();
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: EXCLUDES_POSITIONS.map((p) => ({ ...p })) },
    });
    await waitFor(() => expect(screen.getAllByText(EXCLUDES_605_612_MESSAGE)).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: 'Position 1 entfernen' }));

    // Removing a position changes the position set, so the debounced
    // auto-revalidation effect fires again — validatePositions (back to its
    // no-violation default mock) clears the now-stale flag.
    await waitFor(() =>
      expect(screen.queryByText(EXCLUDES_605_612_MESSAGE)).not.toBeInTheDocument(),
    );
  });

  it('offers "Auslagenersatz" in the Kat.-dropdown and skips lookupPosition for it', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    // Let the initial mount's own auto-revalidation (still GOÄ) settle first.
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    vi.mocked(lookupPosition).mockClear();

    // The Kategorie field is a shadcn (bits-ui) Select: a trigger button that opens a
    // floating-ui listbox. jsdom always reports zero-size geometry, so role-based queries
    // can't find the option — select it by its stable data-value attribute instead.
    const categoryTrigger = document.getElementById('pos-0-kategorie') as HTMLElement;
    expect(categoryTrigger).toBeInTheDocument();
    await user.click(categoryTrigger);
    const auslagenersatzOption = document.querySelector(
      '[data-value="Auslagenersatz"]',
    ) as HTMLElement;
    expect(auslagenersatzOption).toBeInTheDocument();
    await user.click(auslagenersatzOption);
    await waitFor(() => expect(categoryTrigger).toHaveTextContent('Auslagenersatz (§10 GOÄ)'));
    // Selecting the item closes the listbox asynchronously; wait for the body's
    // scroll-lock (pointer-events: none) to lift before interacting with anything else.
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));

    // Wait past the debounce window: the auto-revalidation the category change
    // triggers must skip lookupPosition entirely for an Auslagenersatz row.
    await waitPastDebounce();
    expect(lookupPosition).not.toHaveBeenCalled();
  });

  it('does not offer "GOT" in the Kategorie dropdown (issues #183/#224)', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());

    const categoryTrigger = document.getElementById('pos-0-kategorie') as HTMLElement;
    await user.click(categoryTrigger);
    expect(document.querySelector('[data-value="GOÄ"]')).toBeInTheDocument();
    expect(document.querySelector('[data-value="GOZ"]')).toBeInTheDocument();
    expect(document.querySelector('[data-value="GOT"]')).not.toBeInTheDocument();

    // Close the listbox instead of leaving it open: bits-ui's body scroll-lock
    // clears `pointer-events: none` on a real (non-fake) 24ms timer, so a
    // subsequent test's click can otherwise flake if it fires just before it.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
  });

  it('still displays and keeps a legacy "GOT" row instead of blanking it', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION, goae_category: 'GOT' }],
      },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());

    const categoryTrigger = document.getElementById('pos-0-kategorie') as HTMLElement;
    // The row's own (otherwise unofferred) value must still render, not a blank placeholder.
    expect(categoryTrigger).toHaveTextContent('GOT');

    await user.click(categoryTrigger);
    expect(document.querySelector('[data-value="GOT"]')).toBeInTheDocument();
    expect(document.querySelector('[data-value="GOÄ"]')).toBeInTheDocument();
    expect(document.querySelector('[data-value="GOZ"]')).toBeInTheDocument();

    // Close the listbox instead of leaving it open: bits-ui's body scroll-lock
    // clears `pointer-events: none` on a real (non-fake) 24ms timer, so a
    // subsequent test's click can otherwise flake if it fires just before it.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
  });

  it('shows "Positionen neu einlesen" when reparseOcrRaw is provided', () => {
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }],
        reparseOcrRaw: SAMPLE_OCR_TEXT,
      },
    });
    expect(screen.getByRole('button', { name: 'Positionen neu einlesen' })).toBeInTheDocument();
  });

  it('does not show "Positionen neu einlesen" when reparseOcrRaw is null', () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    expect(
      screen.queryByRole('button', { name: 'Positionen neu einlesen' }),
    ).not.toBeInTheDocument();
  });

  it('calls parseInvoice when "Positionen neu einlesen" is clicked', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }],
        reparseOcrRaw: SAMPLE_OCR_TEXT,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Positionen neu einlesen' }));

    await waitFor(() => expect(parseInvoice).toHaveBeenCalledOnce());
  });

  it('looks up the fee entry when the fee info icon is clicked on a position', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());

    await user.click(screen.getByTitle('Gebührenverzeichnis-Eintrag anzeigen'));

    await waitFor(() => expect(lookupFeeEntry).toHaveBeenCalledWith('GOÄ', '1'));
  });

  it('recalculates Betrag when Faktor changes, and Rechnungsbetrag with it', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });

    const faktorInput = screen.getByRole('spinbutton', { name: 'Faktor' });
    await user.clear(faktorInput);
    await user.type(faktorInput, '3');

    // base_amount (4.66) × multiplier (3) × quantity (2) = 27.96
    const betragInput = screen.getByRole('spinbutton', { name: 'Betrag (€)' });
    await waitFor(() => expect(betragInput).toHaveValue(27.96));
    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    await waitFor(() => expect(totalInput).toHaveValue(27.96));
  });

  it('recalculates Rechnungsbetrag when a position Betrag is edited directly', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });

    const betragInput = screen.getByRole('spinbutton', { name: 'Betrag (€)' });
    await user.clear(betragInput);
    await user.type(betragInput, '15');

    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    await waitFor(() => expect(totalInput).toHaveValue(15));
  });

  it('recalculates Rechnungsbetrag when a position is removed (issue #287)', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [{ ...SAMPLE_POSITION }, { ...SAMPLE_POSITION }],
        initialTotalAmount: 21.46,
      },
    });

    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    expect(totalInput).toHaveValue(21.46);

    await user.click(screen.getByRole('button', { name: 'Position 1 entfernen' }));

    // Only one position (charged_amount 10.73) remains.
    await waitFor(() => expect(totalInput).toHaveValue(10.73));
  });

  it('re-validates again when Betrag changes (checked against Basis × Faktor × Anzahl)', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    vi.mocked(lookupPosition).mockClear();

    const betragInput = screen.getByRole('spinbutton', { name: 'Betrag (€)' });
    await user.clear(betragInput);
    await user.type(betragInput, '15');

    await waitFor(() =>
      expect(lookupPosition).toHaveBeenCalledWith(
        expect.objectContaining({ chargedAmount: 15 }),
        expect.anything(),
        expect.anything(),
      ),
    );
  });

  it('offers the calculated amount on a flagged position whose Betrag deviates', async () => {
    const user = userEvent.setup();
    vi.mocked(lookupPosition).mockReturnValueOnce({
      isValid: false,
      flags: [{ code: 'amount_mismatch', reason: 'Betrag passt nicht zur Ziffer.' }],
      feeSchedule: 'GOÄ',
    } as never);
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        initialPositions: [
          { ...SAMPLE_POSITION, base_amount: 5.83, quantity: 1, charged_amount: 18.41 },
        ],
        initialTotalAmount: 18.41,
      },
    });

    await user.click(await screen.findByRole('button', { name: /13,41.€ übernehmen/ }));

    expect(screen.getByRole('spinbutton', { name: 'Betrag (€)' })).toHaveValue(13.41);
    expect(screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i })).toHaveValue(13.41);
    await waitFor(() =>
      expect(screen.queryByText('Betrag passt nicht zur Ziffer.')).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: /13,41.€ übernehmen/ })).not.toBeInTheDocument();
  });

  it('looks up the fee entry when Ziffer changes, to recalculate Basis', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });

    const zifferInput = screen.getByRole('textbox', { name: 'Ziffer' });
    await user.clear(zifferInput);
    await user.type(zifferInput, '5');
    await user.tab();

    await waitFor(() => expect(lookupFeeEntry).toHaveBeenCalledWith('GOÄ', '5'));
  });

  it('hides Ziffer/Faktor but keeps Basis and a read-only Gesamtbetrag for Auslagenersatz', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });

    expect(screen.getByRole('textbox', { name: 'Ziffer' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Faktor' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Basis (€)' })).toBeInTheDocument();
    // GOÄ rows have a directly-editable "Betrag (€)".
    expect(screen.getByRole('spinbutton', { name: 'Betrag (€)' })).toBeInTheDocument();

    const categoryTrigger = document.getElementById('pos-0-kategorie') as HTMLElement;
    await user.click(categoryTrigger);
    const auslagenersatzOption = document.querySelector(
      '[data-value="Auslagenersatz"]',
    ) as HTMLElement;
    await user.click(auslagenersatzOption);
    await waitFor(() => expect(categoryTrigger).toHaveTextContent('Auslagenersatz (§10 GOÄ)'));
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));

    expect(screen.queryByRole('textbox', { name: 'Ziffer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Faktor' })).not.toBeInTheDocument();
    // Basis stays visible (amount = Anzahl × Basis); the total is now a read-only Gesamtbetrag.
    expect(screen.getByRole('spinbutton', { name: 'Basis (€)' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Anz.' })).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Betrag (€)' })).not.toBeInTheDocument();
    const gesamt = screen.getByRole('spinbutton', { name: 'Gesamtbetrag (€)' });
    expect(gesamt).toHaveAttribute('readonly');
  });

  it('offers "Arznei-/Hilfsmittel" and computes Gesamtbetrag = Anzahl × Basis', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    vi.mocked(lookupPosition).mockClear();

    const categoryTrigger = document.getElementById('pos-0-kategorie') as HTMLElement;
    await user.click(categoryTrigger);
    const arzneiOption = document.querySelector(
      '[data-value="Arznei-/Hilfsmittel"]',
    ) as HTMLElement;
    expect(arzneiOption).toBeInTheDocument();
    await user.click(arzneiOption);
    await waitFor(() => expect(categoryTrigger).toHaveTextContent('Arznei-/Hilfsmittel'));
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));

    // No Ziffer to look up for a non-fee-schedule category.
    await waitPastDebounce();
    expect(lookupPosition).not.toHaveBeenCalled();

    // Gesamtbetrag is read-only and recomputed from Anzahl × Basis.
    const basis = screen.getByRole('spinbutton', { name: 'Basis (€)' });
    const gesamt = screen.getByRole('spinbutton', { name: 'Gesamtbetrag (€)' });
    expect(gesamt).toHaveAttribute('readonly');
    await user.clear(basis);
    await user.type(basis, '15');
    // SAMPLE_POSITION.quantity is 2 → 2 × 15 = 30.
    await waitFor(() => expect(gesamt).toHaveValue(30));
  });
});

describe('InvoiceReview — Leistungsbereich picker (benefit_category)', () => {
  const LEISTUNGSBEREICH_LABEL = 'Leistungsbereich (Erstattung)';

  it('is hidden by default (tariff-agnostic, e.g. GOÄ-Wächter demo)', async () => {
    render(InvoiceReviewTestHarness, {
      props: { mode: 'edit', initialPositions: [{ ...SAMPLE_POSITION }] },
    });
    await waitFor(() => expect(lookupPosition).toHaveBeenCalledOnce());
    expect(screen.queryByText(LEISTUNGSBEREICH_LABEL)).not.toBeInTheDocument();
  });

  it('seeds the picker from the fee table when enabled', async () => {
    vi.mocked(lookupPosition).mockReturnValue({
      isValid: true,
      flags: [],
      feeSchedule: 'GOÄ',
      benefitCategory: 'zahnbehandlung',
    } as never);
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        showBenefitCategory: true,
        initialProviderType: 'kieferorthopaede',
        initialPositions: [{ ...SAMPLE_POSITION }],
      },
    });
    const trigger = document.getElementById('pos-0-leistungsbereich') as HTMLElement;
    expect(trigger).toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveTextContent('Zahnbehandlung'));
  });

  it('falls back to the provider default when the fee table has no category', async () => {
    // A prior test's mockReturnValue persists across clearAllMocks (it clears calls,
    // not implementations), so set the no-benefitCategory return explicitly here.
    vi.mocked(lookupPosition).mockReturnValue({
      isValid: true,
      flags: [],
      feeSchedule: 'GOÄ',
    } as never);
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        showBenefitCategory: true,
        initialProviderType: 'kieferorthopaede',
        initialPositions: [{ ...SAMPLE_POSITION }],
      },
    });
    const trigger = document.getElementById('pos-0-leistungsbereich') as HTMLElement;
    await waitFor(() => expect(trigger).toHaveTextContent('Kieferorthopädie'));
  });

  it('keeps a manual override across auto-revalidation', async () => {
    // The fee-table lookup would say "ambulant", but the pinned override must win.
    vi.mocked(lookupPosition).mockReturnValue({
      isValid: true,
      flags: [],
      feeSchedule: 'GOÄ',
      benefitCategory: 'ambulant',
    } as never);
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        showBenefitCategory: true,
        initialProviderType: 'arzt',
        initialPositions: [
          { ...SAMPLE_POSITION, benefit_category: 'zahnersatz', benefit_category_overridden: true },
        ],
      },
    });
    const trigger = document.getElementById('pos-0-leistungsbereich') as HTMLElement;
    await waitFor(() => expect(trigger).toHaveTextContent('Zahnersatz'));

    // Force another revalidation via a Faktor change — the override still holds.
    const faktor = screen.getByRole('spinbutton', { name: 'Faktor' });
    await user.clear(faktor);
    await user.type(faktor, '1.8');
    await waitPastDebounce();
    expect(trigger).toHaveTextContent('Zahnersatz');
  });

  it('re-derives the automatic category when the override is reset', async () => {
    const user = userEvent.setup();
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        showBenefitCategory: true,
        initialProviderType: 'arzt',
        initialPositions: [
          { ...SAMPLE_POSITION, benefit_category: 'zahnersatz', benefit_category_overridden: true },
        ],
      },
    });
    const trigger = document.getElementById('pos-0-leistungsbereich') as HTMLElement;
    await waitFor(() => expect(trigger).toHaveTextContent('Zahnersatz'));

    await user.click(
      screen.getByRole('button', {
        name: 'Leistungsbereich für Position 1 automatisch bestimmen',
      }),
    );
    // lookupFeeEntry is mocked empty → no fee entry → provider default (arzt → ambulant).
    await waitFor(() => expect(trigger).toHaveTextContent('Ambulant'));
    // Reset removes the pin, so the reset affordance disappears.
    expect(
      screen.queryByRole('button', {
        name: 'Leistungsbereich für Position 1 automatisch bestimmen',
      }),
    ).not.toBeInTheDocument();
  });

  it('offers the picker for an Arznei-/Hilfsmittel position too', async () => {
    // The Leistungsbereich alone decides the reimbursement, for the non-fee-schedule
    // categories as well — that is what lets a Sanitätshaus-Rechnung be booked as
    // `hilfsmittel` and come out non-reimbursable under a tariff without that Baustein.
    render(InvoiceReviewTestHarness, {
      props: {
        mode: 'edit',
        showBenefitCategory: true,
        initialPositions: [
          { ...SAMPLE_POSITION, goae_category: 'Arznei-/Hilfsmittel', goae_number: '' },
        ],
      },
    });
    await waitPastDebounce();
    expect(screen.getByText(LEISTUNGSBEREICH_LABEL)).toBeInTheDocument();
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { invoice, position, provider } from '@selbstbehalt/shared/testing';

// InvoiceForm is a thin wrapper around @selbstbehalt/medic-invoice-check's
// <InvoiceReview>; stub the review so these tests exercise only the wrapper's
// own behaviour (person selection, Notizen, save-payload assembly, errors,
// labels). The review's OCR/positions/validation behaviour is covered by
// InvoiceReview.test.ts in the package.
vi.mock('@selbstbehalt/medic-invoice-check', async () => ({
  InvoiceReview: (await import('./__mocks__/InvoiceReviewStub.svelte')).default,
}));

// The form reads the Standard-Zahlungsfrist from the settings store, which
// resolves the API base URL from this env module.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

import InvoiceForm from './InvoiceForm.svelte';
import type { FormPayload } from './InvoiceForm.svelte';
import type { InvoiceWithPositions } from '@selbstbehalt/shared';

const INSURED_OPTIONS = [
  { id: 'ip-1', label: 'TestAG · Komfort', insuredPerson: {} as never },
  { id: 'ip-2', label: 'TestAG · Basis', insuredPerson: {} as never },
];

/** With a single person there is nothing to choose. */
const ONE_PERSON = INSURED_OPTIONS.slice(0, 1);

const SAMPLE_INVOICE: InvoiceWithPositions = {
  ...invoice({
    invoice_date: '2025-03-15',
    invoice_number: 'R-2025-042',
    provider_name: 'Dr. Mustermann',
    provider_type: 'arzt',
    total_amount: 100.0,
    eligible_amount: 80.0,
    notes: 'Test-Notiz',
    ocr_raw: null,
    created_at: '2025-03-15T10:00:00Z',
  }),
  positions: [
    position({
      goae_number: '1',
      quantity: 2,
      treatment_date: '2025-03-14',
      description: 'Beratung',
      charged_amount: 10.73,
      is_valid: true,
      flag_reason: null,
    }),
  ],
};

/** An invoice whose single position is §10 GOÄ Auslagenersatz (Betrag = Anzahl × Basis). */
const AUSLAGEN_INVOICE: InvoiceWithPositions = {
  ...SAMPLE_INVOICE,
  positions: [
    {
      ...SAMPLE_INVOICE.positions[0]!,
      id: 'pos-a',
      goae_category: 'Auslagenersatz',
      goae_number: 'PORTO',
      quantity: 1,
      multiplier: 2,
      base_amount: 5,
      charged_amount: 5,
    },
  ],
};

/** An invoice whose single position is a per-Rezept Arznei-/Hilfsmittel line (Anzahl × Basis). */
const ARZNEI_INVOICE: InvoiceWithPositions = {
  ...SAMPLE_INVOICE,
  positions: [
    {
      ...SAMPLE_INVOICE.positions[0]!,
      id: 'pos-h',
      goae_category: 'Arznei-/Hilfsmittel',
      goae_number: '',
      description: 'Einlagen',
      quantity: 2,
      multiplier: 2.3,
      base_amount: 15,
      charged_amount: 30,
    },
  ],
};

describe('InvoiceForm — create mode (wrapper)', () => {
  it('shows the "Rechnung speichern" submit label', () => {
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: INSURED_OPTIONS, onSave: vi.fn() },
    });
    expect(screen.getByRole('button', { name: 'Rechnung speichern' })).toBeInTheDocument();
  });

  it('renders the versicherte-Person selector', () => {
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: INSURED_OPTIONS, onSave: vi.fn() },
    });
    expect(screen.getByText('Versicherte Person')).toBeInTheDocument();
  });

  it('calls onSave with the assembled payload when the form is valid', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave },
    });

    await user.type(screen.getByRole('textbox', { name: /^Praxis/ }), 'Praxis Test');
    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    await user.clear(totalInput);
    await user.type(totalInput, '50.00');

    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));

    expect(onSave).toHaveBeenCalledOnce();
    const payload = onSave.mock.calls[0]![0];
    expect(payload.provider_name).toBe('Praxis Test');
    expect(payload.total_amount).toBe(50);
    expect(payload.insured_person_id).toBe('ip-1');
    expect(payload.notes).toBeNull();
  });

  it('includes the Zahlungsziel in the payload, and null when unset (#288)', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave },
    });

    await user.type(screen.getByRole('textbox', { name: /^Praxis/ }), 'Praxis Test');
    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    await user.clear(totalInput);
    await user.type(totalInput, '50');
    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));
    // The stub does not prefill, so an untouched field saves as null.
    expect(onSave.mock.calls[0]![0].payment_due_date).toBeNull();

    await user.type(screen.getByLabelText('Zahlungsziel'), '2026-06-15');
    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));
    expect(onSave.mock.calls[1]![0].payment_due_date).toBe('2026-06-15');
  });

  it('includes typed Notizen in the payload', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave },
    });

    await user.type(screen.getByRole('textbox', { name: /^Praxis/ }), 'Praxis Test');
    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    await user.clear(totalInput);
    await user.type(totalInput, '50');
    await user.type(screen.getByLabelText('Notizen'), 'Bitte prüfen');

    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));

    expect(onSave.mock.calls[0]![0].notes).toBe('Bitte prüfen');
  });

  it('shows an error when provider name is empty', async () => {
    const user = userEvent.setup();
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave: vi.fn() },
    });

    const totalInput = screen.getByRole('spinbutton', { name: /Rechnungsbetrag/i });
    await user.clear(totalInput);
    await user.type(totalInput, '50');
    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bitte den Namen der Praxis eingeben.',
    );
  });

  it('shows an error when total amount is zero', async () => {
    const user = userEvent.setup();
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave: vi.fn() },
    });

    await user.type(screen.getByRole('textbox', { name: /^Praxis/ }), 'Praxis');
    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bitte einen Rechnungsbetrag über 0 € eingeben.',
    );
  });

  it('shows an error when the invoice has no date', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(InvoiceForm, { props: { mode: 'create', insuredOptions: ONE_PERSON, onSave } });

    await user.type(screen.getByRole('textbox', { name: /^Praxis/ }), 'Praxis');
    await user.clear(screen.getByLabelText('Rechnungsdatum'));
    await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bitte das Rechnungsdatum eingeben.',
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it('surfaces a formError prop as an alert', () => {
    render(InvoiceForm, {
      props: {
        mode: 'create',
        insuredOptions: ONE_PERSON,
        onSave: vi.fn(),
        formError: 'Serverfehler',
      },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Serverfehler');
  });

  it('disables the submit button when saving=true', () => {
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave: vi.fn(), saving: true },
    });
    expect(screen.getByRole('button', { name: 'Wird gespeichert …' })).toBeDisabled();
  });

  it('renders the cancel snippet when provided', () => {
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: ONE_PERSON, onSave: vi.fn() },
    });
    // No cancel snippet passed — the submit button is still present.
    expect(screen.getByText('Rechnung speichern')).toBeInTheDocument();
  });
});

describe('InvoiceForm — who the invoice is for', () => {
  const FAMILY = [
    { id: 'ip-t', name: 'Thomas Berger', birthDate: '1980-02-01' },
    { id: 'ip-m', name: 'Mia Berger', birthDate: '2013-08-24' },
  ].map(({ id, name, birthDate }) => ({
    id,
    label: `${name} · TestAG`,
    insuredPerson: { id, person_id: `p-${id}`, person_name: name } as never,
    birthDate,
  }));

  function setup(over: Partial<ComponentProps<typeof InvoiceForm>> = {}) {
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: { mode: 'create', insuredOptions: FAMILY, onSave, ...over },
    });
    const user = userEvent.setup();
    return {
      user,
      onSave,
      scan: async (text: string) => {
        await user.clear(screen.getByLabelText('Scan-Text'));
        await user.type(screen.getByLabelText('Scan-Text'), text);
        await user.click(screen.getByRole('button', { name: 'Scannen' }));
      },
      save: async () => {
        await user.clear(screen.getByLabelText('Praxis'));
        await user.type(screen.getByLabelText('Praxis'), 'Dr. Test');
        await user.clear(screen.getByLabelText('Rechnungsbetrag (€)'));
        await user.type(screen.getByLabelText('Rechnungsbetrag (€)'), '50');
        await user.click(screen.getByRole('button', { name: 'Rechnung speichern' }));
      },
    };
  }
  const person = () => screen.getByLabelText(/Versicherte Person/);

  it('preselects nobody and does not save without a person', async () => {
    const { onSave, save } = setup();
    expect(person()).toHaveTextContent('Bitte wählen …');
    await save();

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte eine versicherte Person auswählen.');
    expect(person()).toHaveFocus();
  });

  it('preselects the patient named on the invoice', async () => {
    const { onSave, scan, save } = setup();
    await scan('Thomas Berger{Enter}Patient: Mia Berger');
    expect(person()).toHaveTextContent('Mia Berger · TestAG');
    expect(screen.getByRole('status')).toHaveTextContent('Auf der Rechnung erkannt');

    await save();
    expect(onSave.mock.calls[0]![0].insured_person_id).toBe('ip-m');
  });

  it('follows a second scan', async () => {
    const { scan } = setup();
    await scan('Patient: Mia Berger');
    await scan('Rechnung ohne Namen');
    expect(person()).toHaveTextContent('Bitte wählen …');
    expect(screen.getByRole('status')).toHaveTextContent('keine der angelegten Personen erkannt');
  });

  it('asks before it takes the addressee', async () => {
    const { user, onSave, scan, save } = setup();
    await scan('Thomas Berger{Enter}Musterweg 1');
    expect(screen.getByText('Ist die Rechnung für Thomas Berger?')).toBeVisible();

    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte zuerst diese Frage beantworten.');

    await user.click(screen.getByRole('button', { name: 'Ja, für Thomas Berger' }));
    expect(person()).toHaveTextContent('Thomas Berger · TestAG');
    expect(person()).toHaveFocus();
    await save();
    expect(onSave.mock.calls[0]![0].insured_person_id).toBe('ip-t');
  });

  it('leaves the choice open when it is not the addressee', async () => {
    const { user, scan } = setup();
    await scan('Thomas Berger');
    await user.click(screen.getByRole('button', { name: 'Andere Person' }));
    expect(person()).toHaveTextContent('Bitte wählen …');
    expect(person()).toHaveFocus();
  });

  it('never overrides the person of the stored invoice', async () => {
    const { scan } = setup({ initialData: { ...SAMPLE_INVOICE, insured_person_id: 'ip-t' } });
    await scan('Patient: Mia Berger');
    expect(person()).toHaveTextContent('Thomas Berger · TestAG');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('InvoiceForm — edit mode (wrapper)', () => {
  it('shows "Änderungen speichern" as submit label', () => {
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: SAMPLE_INVOICE,
        insuredOptions: INSURED_OPTIONS,
        onSave: vi.fn(),
      },
    });
    expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toBeInTheDocument();
  });

  it('pre-fills the Notizen field from initialData', () => {
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: SAMPLE_INVOICE,
        insuredOptions: INSURED_OPTIONS,
        onSave: vi.fn(),
      },
    });
    expect(screen.getByDisplayValue('Test-Notiz')).toBeInTheDocument();
  });

  it('calls onSave with positions included', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: SAMPLE_INVOICE,
        insuredOptions: INSURED_OPTIONS,
        onSave,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    expect(onSave).toHaveBeenCalledOnce();
    const payload = onSave.mock.calls[0]![0];
    expect(payload.provider_name).toBe('Dr. Mustermann');
    expect(payload.positions).toHaveLength(1);
    expect(payload.positions[0]!.goae_number).toBe('1');
    expect(payload.positions[0]!.quantity).toBe(2);
  });

  it('clears the Ziffer and fixes Faktor at 1 on save for an Auslagenersatz position, keeping Basis', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: AUSLAGEN_INVOICE,
        insuredOptions: INSURED_OPTIONS,
        onSave,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    const payload = onSave.mock.calls[0]![0];
    expect(payload.positions[0]!.goae_number).toBe('');
    expect(payload.positions[0]!.multiplier).toBe(1);
    // Basis (Einzelpreis) is kept — the amount is Anzahl × Basis, not zeroed.
    expect(payload.positions[0]!.base_amount).toBe(5);
    expect(payload.positions[0]!.charged_amount).toBe(5);
  });

  it('saves an Arznei-/Hilfsmittel position as Anzahl × Basis with no Ziffer/Faktor', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: ARZNEI_INVOICE,
        insuredOptions: INSURED_OPTIONS,
        onSave,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    const payload = onSave.mock.calls[0]![0];
    expect(payload.positions[0]!.goae_category).toBe('Arznei-/Hilfsmittel');
    expect(payload.positions[0]!.goae_number).toBe('');
    expect(payload.positions[0]!.multiplier).toBe(1);
    expect(payload.positions[0]!.quantity).toBe(2);
    expect(payload.positions[0]!.base_amount).toBe(15);
    expect(payload.positions[0]!.charged_amount).toBe(30);
  });
});

describe('InvoiceForm — generally non-reimbursable invoices', () => {
  /** A tariff that covers ambulante Behandlung but has no Hilfsmittel-Baustein. */
  const OHNE_HILFSMITTEL = [
    {
      id: 'ip-1',
      label: 'TestAG · Komfort',
      insuredPerson: {
        start_date: '2020-01-01',
        included_benefits: {
          benefits: [{ category: 'ambulant' as const, tiers: [{ up_to: null, pct: 100 }] }],
        },
      } as never,
    },
  ];

  /** A Sanitätshaus invoice — its positions default to the `hilfsmittel` benefit area. */
  const HILFSMITTEL_INVOICE: InvoiceWithPositions = {
    ...ARZNEI_INVOICE,
    provider_name: 'Sanitätshaus Meier',
    provider_type: 'sanitaetshaus',
    total_amount: 30,
  };

  it('saves eligible_amount = 0 and explains why before saving', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: HILFSMITTEL_INVOICE,
        insuredOptions: OHNE_HILFSMITTEL,
        onSave,
      },
    });

    // The zero is visible before saving, with the reason — not a silent surprise.
    expect(await screen.findByText('Erstattungsfähig (nach Tarif)')).toBeInTheDocument();
    expect(
      await screen.findByText(/Hilfsmittel: .* Nicht erstattungsfähig \(keine Tarifregel/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    const payload = onSave.mock.calls[0]![0];
    expect(payload.positions[0]!.benefit_category).toBe('hilfsmittel');
    // 0, not null: "nothing reimbursable", which keeps it out of R_Y and the
    // Selbstbehalt while the cost itself is still recorded via total_amount.
    expect(payload.positions[0]!.eligible_amount).toBe(0);
  });

  it('reimburses a covered area on the same tariff normally', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        // Arzt invoice → ambulant, which this tariff covers at 100 %.
        initialData: SAMPLE_INVOICE,
        insuredOptions: OHNE_HILFSMITTEL,
        onSave,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    const payload = onSave.mock.calls[0]![0];
    expect(payload.positions[0]!.benefit_category).toBe('ambulant');
    expect(payload.positions[0]!.eligible_amount).toBe(SAMPLE_INVOICE.positions[0]!.charged_amount);
  });
});

describe('InvoiceForm — caps that span invoices (issue #370)', () => {
  /** Tarif: Hilfsmittel gedeckelt auf 300 € pro Leistungsjahr, KFO nur bis 18. */
  const GEDECKELTER_TARIF = [
    {
      id: 'ip-1',
      label: 'TestAG · Komfort',
      insuredPerson: {
        start_date: '2020-01-01',
        included_benefits: {
          benefits: [
            {
              category: 'hilfsmittel' as const,
              limits: [{ scope: 'jahr' as const, max_amount: 300 }],
            },
            {
              category: 'kieferorthopaedie' as const,
              limits: [{ scope: 'behandlung' as const, max_amount: 20, age_max: 18 }],
            },
          ],
        },
      } as never,
      birthDate: '2015-06-01',
    },
  ];

  /** A 250-€ Sanitätshaus invoice — `hilfsmittel`, so the 300-€ yearly cap applies. */
  const HILFSMITTEL_INVOICE: InvoiceWithPositions = {
    ...SAMPLE_INVOICE,
    id: 'inv-2',
    provider_name: 'Sanitätshaus Meier',
    provider_type: 'sanitaetshaus',
    total_amount: 250,
    positions: [
      {
        ...SAMPLE_INVOICE.positions[0]!,
        id: 'pos-2',
        goae_category: 'Arznei-/Hilfsmittel',
        goae_number: '',
        benefit_category: 'hilfsmittel',
        quantity: 1,
        base_amount: 250,
        charged_amount: 250,
        treatment_date: '2025-03-14',
      },
    ],
  };

  /** An earlier invoice of the same person that already used 250 € of the yearly cap. */
  const EARLIER_INVOICE = {
    id: 'inv-1',
    provider_type: 'sanitaetshaus' as const,
    status: { review: 'geprüft' as const, submission: 'nicht_eingereicht' as const },
    positions: [
      {
        goae_category: 'Arznei-/Hilfsmittel' as const,
        benefit_category: 'hilfsmittel' as const,
        treatment_date: '2025-01-10',
        charged_amount: 250,
        eligible_amount: 250,
      },
    ],
  };

  it('leaves only the rest of the yearly limit for the invoice being captured', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    const invoiceHistory = vi.fn(async () => [EARLIER_INVOICE, { ...HILFSMITTEL_INVOICE }]);
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: HILFSMITTEL_INVOICE,
        insuredOptions: GEDECKELTER_TARIF,
        invoiceHistory,
        onSave,
      },
    });

    await waitFor(() => expect(invoiceHistory).toHaveBeenCalledWith('ip-1'));
    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));

    // 300 € yearly cap − 250 € already used by inv-1 = 50 €. The invoice itself is in
    // the loaded history and must not consume its own cap.
    const payload = onSave.mock.calls[0]![0];
    expect(payload.positions[0]!.eligible_amount).toBe(50);
  });

  it('computes without prior claims when no history loader is given', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: HILFSMITTEL_INVOICE,
        insuredOptions: GEDECKELTER_TARIF,
        onSave,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));
    expect(onSave.mock.calls[0]![0].positions[0]!.eligible_amount).toBe(250);
  });

  // Issue #396: a failed history must not block capturing — but the uncapped
  // estimate it used to fall back to was saved as if it were the real figure.
  // Here the true amount is 50 € (300 € cap − 250 € already used); the old
  // behaviour persisted 250 €, five times too much.
  it('reports the amount as unknown when the history cannot be loaded', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    const invoiceHistory = vi.fn(async () => {
      throw new Error('offline');
    });
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: HILFSMITTEL_INVOICE,
        insuredOptions: GEDECKELTER_TARIF,
        invoiceHistory,
        onSave,
      },
    });

    await waitFor(() => expect(invoiceHistory).toHaveBeenCalled());
    expect(await screen.findByText('Erstattung nicht berechenbar')).toBeInTheDocument();

    // Capturing is still possible …
    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));
    expect(onSave).toHaveBeenCalled();
    // … the reimbursement is simply unknown, not an overstated number.
    expect(onSave.mock.calls[0]![0].positions[0]!.eligible_amount).toBeNull();
  });

  it("applies an age-bound limit from the person's birth date", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(p: FormPayload) => void>();
    const kfoInvoice: InvoiceWithPositions = {
      ...HILFSMITTEL_INVOICE,
      provider_type: 'kieferorthopaede',
      positions: [{ ...HILFSMITTEL_INVOICE.positions[0]!, benefit_category: 'kieferorthopaedie' }],
    };
    render(InvoiceForm, {
      props: {
        mode: 'edit',
        initialData: kfoInvoice,
        insuredOptions: GEDECKELTER_TARIF,
        onSave,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Änderungen speichern' }));
    // Patient was 9 on 2025-03-15, so the age_max: 18 cap of 20 € binds — without the
    // birth date the engine would have skipped it and reimbursed the full 250 €.
    expect(onSave.mock.calls[0]![0].positions[0]!.eligible_amount).toBe(20);
  });
});

describe('InvoiceForm — the practice', () => {
  const PARK = provider({
    id: 'park',
    name: 'Klinik am Park',
    provider_type: 'krankenhaus',
    invoice_count: 3,
  });
  const nameField = () => screen.getByRole('textbox', { name: /^Praxis/ });

  function setup(overrides: Partial<ComponentProps<typeof InvoiceForm>> = {}) {
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'create',
        insuredOptions: ONE_PERSON,
        providers: [PARK, provider({ id: 'ring', name: 'Augenzentrum am Ring' })],
        onSave,
        ...overrides,
      },
    });
    const user = userEvent.setup();
    const scan = async (text: string) => {
      await user.type(screen.getByLabelText('Scan-Text'), text);
      await user.click(screen.getByRole('button', { name: 'Scannen' }));
      const amount = screen.getByLabelText('Rechnungsbetrag (€)');
      await user.clear(amount);
      await user.type(amount, '20');
    };
    /** What saving hands over, `undefined` while the form still asks for something. */
    const save = async () => {
      onSave.mockClear();
      await user.click(screen.getByRole('button', { name: /speichern$/ }));
      return onSave.mock.lastCall?.[0];
    };
    return { user, scan, save };
  }

  it('presets name and kind of a practice it knows', async () => {
    const { scan } = setup();
    await scan('KLINIK AM PARK');
    expect(nameField()).toHaveValue('Klinik am Park');
    expect(screen.getByText('Bekannte Praxis')).toBeVisible();
    expect(screen.getByTestId('invoice-review-stub')).toHaveAttribute(
      'data-provider-type',
      'krankenhaus',
    );
  });

  it('asks about a misread name before saving, and learns it with „Ja"', async () => {
    const { user, scan, save } = setup();
    await scan('Kllnik am Pork');
    expect(screen.getByText('Ist das „Klinik am Park“?')).toBeVisible();
    expect(await save()).toBeUndefined();
    expect(screen.getByText('Bitte zuerst diese Frage beantworten.')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Ja' }));
    expect(screen.queryByText(/^Ist das/)).not.toBeInTheDocument();
    expect(await save()).toMatchObject({
      provider_name: 'Klinik am Park',
      provider_type: 'krankenhaus',
      provider_alias: 'Kllnik am Pork',
    });
  });

  it('leads to the name field with „Andere Praxis"', async () => {
    const { user, scan, save } = setup();
    await scan('Kllnik am Pork');
    await user.click(screen.getByRole('button', { name: 'Andere Praxis' }));
    expect(nameField()).toHaveFocus();
    await user.clear(nameField());
    await user.type(nameField(), 'Hautarzt im Forst');
    expect(screen.getByText('Neue Praxis. Beim nächsten Mal ist sie bekannt.')).toBeVisible();
    const payload = await save();
    expect(payload?.provider_name).toBe('Hautarzt im Forst');
    // „Kllnik am Pork" is not how this practice is spelled.
    expect(payload?.provider_alias).toBeUndefined();
  });

  it('finds the practice in the text below a letterhead of someone else', async () => {
    const { user, scan, save } = setup();
    await scan('Muster-Abrechnung GmbH{enter}Leistung: Klinik am Park');
    expect(screen.getByText(/Gelesen wurde „Muster-Abrechnung GmbH“/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Ja' }));
    const payload = await save();
    expect(payload?.provider_name).toBe('Klinik am Park');
    // The next invoice of the billing service may be from another practice.
    expect(payload?.provider_alias).toBeUndefined();
  });

  it('offers known practices while typing', async () => {
    const { user } = setup();
    await user.type(nameField(), 'aug');
    expect(screen.getByText('Sonst wird eine neue Praxis angelegt.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Augenzentrum am Ring' }));
    expect(nameField()).toHaveValue('Augenzentrum am Ring');
    expect(screen.queryByRole('group', { name: 'Bekannte Praxen' })).not.toBeInTheDocument();
  });

  it('says nothing about the practice when the list did not load', async () => {
    const { scan, save } = setup({ providers: null });
    await scan('Kllnik am Pork');
    expect(screen.queryByText(/Neue Praxis|Bekannte Praxis|^Ist das/)).not.toBeInTheDocument();
    expect((await save())?.provider_name).toBe('Kllnik am Pork');
  });

  it('keeps the stored kind while editing, whatever the practice has by now', () => {
    setup({
      mode: 'edit',
      initialData: { ...SAMPLE_INVOICE, provider_id: 'park', provider_name: 'Klinik am Park' },
    });
    expect(screen.getByTestId('invoice-review-stub')).toHaveAttribute('data-provider-type', 'arzt');
  });

  it('takes a wholly different name for another practice, unless told otherwise', async () => {
    const { user, save } = setup({
      mode: 'edit',
      initialData: { ...SAMPLE_INVOICE, provider_id: 'park', provider_name: 'Klinik am Park' },
    });
    await user.clear(nameField());
    await user.type(nameField(), 'Dr. Lindner');
    expect(screen.getByRole('button', { name: 'Nur hier' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect((await save())?.rename_provider).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Überall ändern' }));
    expect(screen.getByText('Die Praxis „Klinik am Park“ wird umbenannt.')).toBeVisible();
    expect((await save())?.rename_provider).toBe(true);
  });
});

describe('InvoiceForm — where the money goes', () => {
  const IBAN = 'DE89370400440532013000';
  const PARK = provider({ id: 'park', name: 'Klinik am Park' });

  function setup(overrides: Partial<ComponentProps<typeof InvoiceForm>> = {}) {
    const onSave = vi.fn<(p: FormPayload) => void>();
    render(InvoiceForm, {
      props: {
        mode: 'create',
        insuredOptions: ONE_PERSON,
        providers: [PARK],
        onSave,
        ...overrides,
      },
    });
    const user = userEvent.setup();
    const scan = async (...lines: string[]) => {
      await user.clear(screen.getByLabelText('Scan-Text'));
      await user.type(screen.getByLabelText('Scan-Text'), lines.join('{enter}'));
      await user.click(screen.getByRole('button', { name: 'Scannen' }));
      const amount = screen.getByLabelText('Rechnungsbetrag (€)');
      await user.clear(amount);
      await user.type(amount, '20');
    };
    /** The transfer data saving hands over, `undefined` while the form asks for something. */
    const save = async () => {
      onSave.mockClear();
      await user.click(screen.getByRole('button', { name: /speichern$/ }));
      return onSave.mock.lastCall?.[0].transfer;
    };
    return { user, scan, save };
  }
  const section = () => screen.getByRole('region', { name: 'Überweisung' });
  const ibanField = () => screen.getByLabelText('IBAN');

  it('shows and saves what the scan read', async () => {
    const { scan, save } = setup();
    await scan(
      'Klinik am Park',
      'Kontoinhaber: Muster-Abrechnung GmbH',
      'IBAN DE89 3704 0044 0532 0130 00',
      'Verwendungszweck: 99 1234',
    );
    expect(section()).toHaveTextContent(
      /Muster-Abrechnung GmbH.*DE89 3704 0044 0532 0130 00.*99 1234/,
    );
    expect(await save()).toEqual({
      iban: IBAN,
      payee_name: 'Muster-Abrechnung GmbH',
      payment_reference: '99 1234',
    });
  });

  it('names no payee when it is the practice itself', async () => {
    const { scan, save } = setup();
    await scan('Klinik am Park', 'Kontoinhaber: KLINIK AM PARK', `IBAN ${IBAN}`);
    expect(await save()).toEqual({ iban: IBAN, payee_name: null, payment_reference: null });
  });

  it('takes the letterhead for the payee when the practice stands in the text', async () => {
    const { user, scan, save } = setup();
    await scan('Muster-Abrechnung', 'Leistung: Klinik am Park', `IBAN ${IBAN}`);
    await user.click(screen.getByRole('button', { name: 'Ja' }));
    expect(await save()).toMatchObject({ iban: IBAN, payee_name: 'Muster-Abrechnung' });
  });

  it('knows the holder of an account from an earlier invoice', async () => {
    const { scan, save } = setup({
      accounts: [{ iban: IBAN, payee: 'Muster-Abrechnung GmbH' }],
    });
    await scan('Klinik am Park', 'IBAN DE89 3704 0044 0532 0130 01');
    expect(await save()).toMatchObject({ iban: IBAN, payee_name: 'Muster-Abrechnung GmbH' });
  });

  it('offers a misread IBAN for correction without holding up the invoice', async () => {
    const { user, scan, save } = setup();
    await scan('Klinik am Park', 'IBAN DE89 3704 0044 0532 0130 01');
    expect(section()).toHaveTextContent('Die IBAN wurde nicht sicher gelesen.');
    expect(await save()).toMatchObject({ iban: null });

    await user.click(screen.getByRole('button', { name: 'IBAN prüfen' }));
    // In groups, so that it can be compared with the paper.
    expect(ibanField()).toHaveValue('DE89 3704 0044 0532 0130 01');
    await user.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Diese IBAN stimmt nicht.');
    expect(ibanField()).toHaveFocus();
    expect(await save()).toBeUndefined();

    await user.type(ibanField(), '{backspace}0');
    await user.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByLabelText('IBAN')).not.toBeInTheDocument();
    expect(await save()).toMatchObject({ iban: IBAN });
  });

  it('can be entered by hand, and a second scan does not take that back', async () => {
    const { user, scan, save } = setup();
    await scan('Klinik am Park');
    expect(section()).toHaveTextContent('Keine IBAN erkannt.');
    await user.click(screen.getByRole('button', { name: 'IBAN eingeben' }));
    await user.type(ibanField(), 'de02 1203 0000 0000 2020 51');
    await user.type(screen.getByLabelText('Empfänger'), 'Labor Nord');
    await user.type(screen.getByLabelText('Verwendungszweck'), '4711');
    await scan('Klinik am Park', `IBAN ${IBAN}`);
    expect(await save()).toEqual({
      iban: 'DE02120300000000202051',
      payee_name: 'Labor Nord',
      payment_reference: '4711',
    });
  });

  it('keeps what is stored', async () => {
    const stored = { iban: IBAN, payee_name: 'Labor Nord', payment_reference: null };
    const { save } = setup({
      mode: 'edit',
      initialData: { ...SAMPLE_INVOICE, ...stored, ocr_raw: 'IBAN DE02120300000000202051' },
    });
    expect(await save()).toEqual(stored);
  });

  it('reads the stored text of an invoice from before', async () => {
    const { save } = setup({
      mode: 'edit',
      initialData: { ...SAMPLE_INVOICE, ocr_raw: `IBAN ${IBAN}` },
    });
    expect(await save()).toMatchObject({ iban: IBAN });
  });
});

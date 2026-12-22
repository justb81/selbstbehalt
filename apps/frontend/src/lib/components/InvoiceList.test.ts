// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { InsuredPerson, Invoice, Person } from '@selbstbehalt/shared';

// Route helper stub — expand the [id] pattern so hrefs are assertable.
vi.mock('$app/paths', () => ({
  resolve: (pattern: string, params?: Record<string, string>) =>
    params ? pattern.replace(/\[(\w+)\]/g, (_, k) => params[k] ?? `[${k}]`) : pattern,
}));

// The Fälligkeits-Badge reads the settings store, which resolves the API base
// URL from this env module.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

import InvoiceList from './InvoiceList.svelte';

function invoice(overrides: Partial<Invoice> & Pick<Invoice, 'id' | 'insured_person_id'>): Invoice {
  return {
    invoice_date: '2025-03-15',
    invoice_number: null,
    provider_name: 'Dr. Test',
    provider_type: 'arzt',
    total_amount: 100,
    self_paid_amount: 0,
    eligible_amount: null,
    status: {
      review: 'neu',
      clarification: 'keine_rückfrage',
      payment: 'offen',
      submission: 'nicht_eingereicht',
      asked_on: null,
      paid_on: null,
    },
    file_path: null,
    ocr_raw: null,
    notes: null,
    created_at: '2025-03-15T10:00:00Z',
    ...overrides,
  };
}

function person(id: string, name: string): Person {
  return { id, name, birth_date: null, created_at: '2025-01-01T00:00:00Z' };
}

function insured(id: string, personId: string, personName = 'Anna Muster'): InsuredPerson {
  return {
    id,
    person_id: personId,
    person_name: personName,
    contract_id: 'c-1',
    kvnr: null,
    tariff_name: null,
    monthly_premium: 500,
    self_retention: 0,
    bre_structure: null,
    included_benefits: null,
    start_date: null,
    end_date: null,
    notes: null,
    created_at: '2025-01-01T00:00:00Z',
  };
}

const INVOICE_ALICE = invoice({
  id: 'inv-a',
  insured_person_id: 'ip-a',
  provider_name: 'Dr. Arzt',
  provider_type: 'arzt',
});
const INVOICE_BOB = invoice({
  id: 'inv-b',
  insured_person_id: 'ip-b',
  provider_name: 'Zahnarzt Weber',
  provider_type: 'zahnarzt',
});
const INVOICES: Invoice[] = [INVOICE_ALICE, INVOICE_BOB];
const PERSONS = [person('p-a', 'Alice'), person('p-b', 'Bob')];
const INSURED = [insured('ip-a', 'p-a'), insured('ip-b', 'p-b')];

describe('InvoiceList', () => {
  it('renders a clickable row linking to the invoice detail', () => {
    render(InvoiceList, { props: { invoices: INVOICES } });
    const link = screen.getByRole('link', { name: 'Dr. Arzt' });
    expect(link).toHaveAttribute('href', '/invoices/inv-a');
  });

  it('shows the provider type as a column value', () => {
    render(InvoiceList, { props: { invoices: INVOICES } });
    expect(screen.getByText('Arzt')).toBeInTheDocument();
    expect(screen.getByText('Zahnarzt')).toBeInTheDocument();
  });

  it('marks an unpaid invoice past its Zahlungsziel as überfällig (#288)', () => {
    render(InvoiceList, {
      props: {
        invoices: [
          invoice({ id: 'inv-x', insured_person_id: 'ip-a', payment_due_date: '2020-01-01' }),
        ],
      },
    });
    expect(screen.getByText(/überfällig$/)).toBeInTheDocument();
  });

  it('shows no Fälligkeits-Badge for an invoice due far out', () => {
    render(InvoiceList, {
      props: {
        invoices: [
          invoice({ id: 'inv-y', insured_person_id: 'ip-a', payment_due_date: '2099-01-01' }),
        ],
      },
    });
    expect(screen.queryByText(/überfällig|Fällig in|Heute fällig/)).not.toBeInTheDocument();
  });

  it('renders Person tabs and filters by the selected person', async () => {
    const user = userEvent.setup();
    render(InvoiceList, {
      props: { invoices: INVOICES, persons: PERSONS, insuredPersons: INSURED },
    });

    expect(screen.getByRole('tab', { name: 'Alle' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dr. Arzt' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zahnarzt Weber' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Bob' }));

    expect(screen.queryByRole('link', { name: 'Dr. Arzt' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zahnarzt Weber' })).toBeInTheDocument();
  });

  it('offers a tab for every insured person, even one without invoices', async () => {
    const user = userEvent.setup();
    render(InvoiceList, {
      props: {
        // Only Alice has invoices; Bob is insured but has none yet.
        invoices: [INVOICE_ALICE],
        persons: PERSONS,
        insuredPersons: INSURED,
      },
    });

    expect(screen.getByRole('tab', { name: 'Alice' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Bob' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Bob' }));

    expect(screen.queryByRole('link', { name: 'Dr. Arzt' })).not.toBeInTheDocument();
    expect(screen.getByText('Keine Rechnungen entsprechen dem Filter.')).toBeInTheDocument();
  });

  it('hides the Person filter when scoped (no person mapping provided)', () => {
    render(InvoiceList, { props: { invoices: INVOICES } });
    expect(screen.queryByRole('tab', { name: 'Alle' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dr. Arzt' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zahnarzt Weber' })).toBeInTheDocument();
  });

  it('offers a create button in the empty state when a href is given', () => {
    render(InvoiceList, { props: { invoices: [], newInvoiceHref: '/invoices/new' } });
    expect(screen.getByText('Noch keine Rechnungen vorhanden.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Erste Rechnung erfassen' })).toHaveAttribute(
      'href',
      '/invoices/new',
    );
  });

  it('marks an invoice the practice still owes an answer for and offers the Klärung filter', () => {
    const asked = {
      ...INVOICE_ALICE,
      status: {
        ...INVOICE_ALICE.status,
        clarification: 'in_klärung' as const,
        asked_on: '2025-03-20',
      },
    };
    render(InvoiceList, {
      props: { invoices: [asked, INVOICE_BOB], initialClarification: 'in_klärung' },
    });
    expect(screen.getByLabelText('Klärung')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dr. Arzt' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Zahnarzt Weber' })).not.toBeInTheDocument();
  });

  it('leaves the Klärung filter out while no invoice raised a question', () => {
    render(InvoiceList, { props: { invoices: INVOICES } });
    expect(screen.queryByLabelText('Klärung')).not.toBeInTheDocument();
  });

  it('preselects the submission filter from initialSubmission when it matches (dashboard deep link)', () => {
    render(InvoiceList, {
      props: { invoices: [INVOICE_ALICE, INVOICE_BOB], initialSubmission: 'nicht_eingereicht' },
    });
    expect(screen.getByRole('link', { name: 'Dr. Arzt' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zahnarzt Weber' })).toBeInTheDocument();
  });

  it('filters out all rows when initialSubmission does not match any invoice', () => {
    render(InvoiceList, {
      props: { invoices: [INVOICE_ALICE, INVOICE_BOB], initialSubmission: 'eingereicht' },
    });
    expect(screen.getByText('Keine Rechnungen entsprechen dem Filter.')).toBeInTheDocument();
  });

  describe('non-reimbursable invoices', () => {
    // eligible_amount = 0 (Hilfsmittel outside the tariff) vs. null (tariff unknown).
    const HILFSMITTEL = invoice({
      id: 'inv-h',
      insured_person_id: 'ip-a',
      provider_name: 'Sanitätshaus Meier',
      provider_type: 'sanitaetshaus',
      eligible_amount: 0,
    });

    it('shows "Nicht erstattungsfähig" instead of a pending submission', () => {
      render(InvoiceList, { props: { invoices: [HILFSMITTEL] } });
      expect(screen.getByText('Nicht erstattungsfähig')).toBeInTheDocument();
      expect(screen.queryByText('Nicht eingereicht')).not.toBeInTheDocument();
    });

    it('keeps them out of the "Nicht eingereicht" filter — that is real pending work', () => {
      render(InvoiceList, {
        props: { invoices: [INVOICE_ALICE, HILFSMITTEL], initialSubmission: 'nicht_eingereicht' },
      });
      expect(screen.getByRole('link', { name: 'Dr. Arzt' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Sanitätshaus Meier' })).not.toBeInTheDocument();
    });

    it('still shows a pending submission when the tariff is simply unknown (null)', () => {
      render(InvoiceList, { props: { invoices: [INVOICE_ALICE] } });
      expect(screen.getByText('Nicht eingereicht')).toBeInTheDocument();
      expect(screen.queryByText('Nicht erstattungsfähig')).not.toBeInTheDocument();
    });
  });
});

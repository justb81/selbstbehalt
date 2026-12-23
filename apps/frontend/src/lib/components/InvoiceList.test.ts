// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { invoiceStatus } from '@selbstbehalt/shared/testing';
import type { InsuredPerson, InvoiceStatus, InvoiceWithPositions } from '@selbstbehalt/shared';

// Route helper stub — expand the [id] pattern so hrefs are assertable.
vi.mock('$app/paths', () => ({
  resolve: (pattern: string, params?: Record<string, string>) =>
    params ? pattern.replace(/\[(\w+)\]/g, (_, k) => params[k] ?? `[${k}]`) : pattern,
}));

// The settings store resolves the API base URL from this env module.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

import { NO_FILTER } from '#lib/utils/invoice-groups.js';
import InvoiceList from './InvoiceList.svelte';

const PAID = { payment: 'bezahlt', paid_on: '2025-03-20' } as const;

function invoice(
  id: string,
  {
    status,
    ...over
  }: Omit<Partial<InvoiceWithPositions>, 'status'> & { status?: Partial<InvoiceStatus> } = {},
): InvoiceWithPositions {
  return {
    id,
    insured_person_id: 'ip-a',
    invoice_date: '2025-03-15',
    payment_due_date: '2099-01-01',
    invoice_number: null,
    provider_id: `prov-${id}`,
    provider_name: `Praxis ${id}`,
    billing_service_id: null,
    provider_type: 'arzt',
    total_amount: 100,
    self_paid_amount: 0,
    eligible_amount: null,
    file_path: null,
    ocr_raw: null,
    notes: null,
    created_at: '2025-03-15T10:00:00Z',
    positions: [],
    ...over,
    status: invoiceStatus({ review: 'geprüft', ...status }),
  };
}

function insured(id: string, personId: string, personName: string): InsuredPerson {
  return {
    id,
    person_id: personId,
    person_name: personName,
    contract_id: 'c-1',
    kvnr: null,
    tariff_name: null,
    monthly_premium: 500,
    self_retention: 600,
    bre_structure: null,
    included_benefits: null,
    start_date: null,
    end_date: null,
    notes: null,
    created_at: '2025-01-01T00:00:00Z',
  };
}

const ALICE = insured('ip-a', 'p-a', 'Alice Muster');
const BOB = insured('ip-b', 'p-b', 'Bob Muster');

function renderList(props: Partial<Parameters<typeof render<typeof InvoiceList>>[1]> & object) {
  return render(InvoiceList, {
    props: { invoices: [], insuredPersons: [ALICE], newInvoiceHref: '/invoices/new', ...props },
  });
}

describe('InvoiceList', () => {
  it('sorts the invoices into labelled sections', () => {
    renderList({ invoices: [invoice('1'), invoice('2', { status: PAID }), invoice('3')] });

    const todo = screen.getByRole('region', { name: 'Zu tun' });
    expect(within(todo).getAllByRole('link')).toHaveLength(2);
    expect(within(todo).getByText('2 Rechnungen')).toBeInTheDocument();
    const kept = screen.getByRole('region', { name: 'Bezahlt, nicht eingereicht' });
    expect(within(kept).getAllByRole('link')).toHaveLength(1);
    expect(within(kept).getByText('1 Rechnung')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Abgeschlossen' })).not.toBeInTheDocument();
  });

  it('makes the whole row one link that says what the invoice is about', () => {
    renderList({ invoices: [invoice('1', { payment_due_date: '2020-01-01' })] });
    const link = screen.getByRole('link', { name: /Praxis 1/ });
    expect(link).toHaveAttribute('href', '/invoices/1');
    expect(link).toHaveTextContent(/Bezahlen, seit \d+ Tagen fällig/);
    expect(link).toHaveTextContent(/100,00/);
    expect(link).toHaveTextContent('15.03.2025');
  });

  it('names the person only where there is more than one', () => {
    const { unmount } = renderList({ invoices: [invoice('1')] });
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    unmount();

    renderList({
      invoices: [invoice('1'), invoice('2', { insured_person_id: 'ip-b' })],
      insuredPersons: [ALICE, BOB],
    });
    expect(screen.getByRole('link', { name: /^Alice Praxis 1/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Bob Praxis 2/ })).toBeInTheDocument();
  });

  it('shows only what the filter lets through and announces how many that are', () => {
    renderList({
      invoices: [invoice('1'), invoice('2', { insured_person_id: 'ip-b' })],
      insuredPersons: [ALICE, BOB],
      filter: { ...NO_FILTER, personId: 'p-b' },
    });
    expect(screen.queryByRole('link', { name: /Praxis 1/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Praxis 2/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 Rechnung');
  });

  it('tells the invoices of one practice apart by their date', () => {
    renderList({
      invoices: [invoice('1'), invoice('2')],
      filter: { ...NO_FILTER, providerId: 'prov-2' },
    });
    const link = screen.getByRole('link', { name: /^15\.03\.2025/ });
    expect(link).toHaveAttribute('href', '/invoices/2');
    expect(link).not.toHaveTextContent('Praxis 2');
  });

  it('says so when the filter lets nothing through', () => {
    renderList({ invoices: [invoice('1')], filter: { ...NO_FILTER, query: 'Zahnarzt' } });
    expect(screen.getByText('Keine Rechnungen entsprechen dem Filter.')).toBeInTheDocument();
  });

  it('folds a long section until asked for the rest', async () => {
    const user = userEvent.setup();
    const invoices = Array.from({ length: 13 }, (_, i) => invoice(`${i}`, { status: PAID }));
    const { rerender } = renderList({ invoices });
    expect(screen.getAllByRole('link')).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: '3 weitere anzeigen' }));
    expect(screen.getAllByRole('link')).toHaveLength(13);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    await rerender({ invoices: [...invoices, invoice('13', { status: PAID })] });
    expect(screen.getAllByRole('link')).toHaveLength(14);
  });

  it('shows every hit of a search without folding', () => {
    const invoices = Array.from({ length: 13 }, (_, i) => invoice(`${i}`, { status: PAID }));
    renderList({ invoices, filter: { ...NO_FILTER, query: 'praxis' } });
    expect(screen.getAllByRole('link')).toHaveLength(13);
  });

  it('marks the opened invoice, even in the folded part, and keeps the filter in the links', () => {
    const invoices = Array.from({ length: 13 }, (_, i) => invoice(`${i}`, { status: PAID }));
    renderList({ invoices, openId: '9', search: '?year=2025' });
    const opened = screen.getByRole('link', { current: 'page' });
    expect(opened).toHaveAttribute('href', '/invoices/9?year=2025');
    // Same date, so sorted by name: „Praxis 9" is the last of the 13.
    expect(screen.getAllByRole('link').at(-1)).toBe(opened);
  });

  it('puts the section headings one level below their surroundings', () => {
    renderList({ invoices: [invoice('1')], headingLevel: 3 });
    expect(screen.getByRole('heading', { level: 3, name: 'Zu tun' })).toBeInTheDocument();
  });

  it('offers to capture the first invoice', () => {
    renderList({});
    expect(screen.getByText('Noch keine Rechnungen vorhanden.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Erste Rechnung erfassen' })).toHaveAttribute(
      'href',
      '/invoices/new',
    );
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('$app/state', () => ({
  page: {
    get url() {
      return new URL(`http://localhost${nav.pathname}`);
    },
  },
}));
vi.mock('$app/paths', () => ({ resolve: () => '/' }));

import Breadcrumbs from './Breadcrumbs.svelte';
import { breadcrumbEntity, setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';

// The entity label is a module singleton — reset it so state can't leak between tests.
afterEach(() => breadcrumbEntity.set(null));

describe('Breadcrumbs', () => {
  it('renders nothing on top-level pages', () => {
    nav.pathname = '/';
    const { container } = render(Breadcrumbs);
    expect(container.querySelector('nav[aria-label="breadcrumb"]')).not.toBeInTheDocument();
  });

  it('renders nothing on a section root', () => {
    nav.pathname = '/invoices';
    const { container } = render(Breadcrumbs);
    expect(container.querySelector('nav[aria-label="breadcrumb"]')).not.toBeInTheDocument();
  });

  it('renders nothing on single-segment pages like /stats and /settings', () => {
    for (const pathname of ['/stats', '/settings']) {
      nav.pathname = pathname;
      const { container } = render(Breadcrumbs);
      expect(container.querySelector('nav[aria-label="breadcrumb"]')).not.toBeInTheDocument();
    }
  });

  it('shows section link and "Neue Rechnung" on /invoices/new', () => {
    nav.pathname = '/invoices/new';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toBeInTheDocument();
    expect(screen.getByText('Neue Rechnung')).toBeInTheDocument();
  });

  it('shows section and a generic fallback on /invoices/[id] without a set label', () => {
    nav.pathname = '/invoices/abc-123';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toBeInTheDocument();
    expect(screen.getByText('Rechnung')).toBeInTheDocument();
  });

  it('shows the real object name on /invoices/[id] when the store is set', () => {
    nav.pathname = '/invoices/abc-123';
    setBreadcrumbEntity('abc-123', 'Dr. Müller');
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toBeInTheDocument();
    expect(screen.getByText('Dr. Müller')).toBeInTheDocument();
  });

  it.each([
    ['practice', '/providers/abc-123', 'Klinik am Park'],
    ['billing service', '/billing-services/abc-123', 'Muster-Abrechnung GmbH'],
  ])('leads from a %s back to the invoices by practice', (_kind, pathname, name) => {
    nav.pathname = pathname;
    setBreadcrumbEntity('abc-123', name);
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toHaveAttribute(
      'href',
      '/invoices?group=provider',
    );
    expect(screen.getByText(name)).toBeInTheDocument();
  });

  it('ignores a stored label that belongs to a different route id', () => {
    nav.pathname = '/insured/abc-123';
    setBreadcrumbEntity('other-id', 'Stale Name');
    render(Breadcrumbs);
    expect(screen.getByText('Versicherte Person')).toBeInTheDocument();
    expect(screen.queryByText('Stale Name')).not.toBeInTheDocument();
  });

  it('links the object crumb and shows "Bearbeiten" on /invoices/[id]/edit', () => {
    nav.pathname = '/invoices/abc-123/edit';
    setBreadcrumbEntity('abc-123', 'Dr. Müller');
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dr. Müller' })).toBeInTheDocument();
    expect(screen.getByText('Bearbeiten')).toBeInTheDocument();
  });

  it('shows "Einreichung" as the action on /invoices/[id]/submit', () => {
    nav.pathname = '/invoices/abc-123/submit';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rechnung' })).toBeInTheDocument();
    expect(screen.getByText('Einreichen')).toBeInTheDocument();
  });

  it('shows breadcrumbs for /contracts/new', () => {
    nav.pathname = '/contracts/new';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Verträge' })).toBeInTheDocument();
    expect(screen.getByText('Neuer Vertrag')).toBeInTheDocument();
  });

  it('carries no "new" label for insured — there is no /insured/new route (issue #461)', () => {
    nav.pathname = '/insured/new';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Versicherte' })).toBeInTheDocument();
    expect(screen.queryByText('Neu')).not.toBeInTheDocument();
  });

  it('leads from a Tarifbaustein back to its person', () => {
    nav.pathname = '/insured/abc-123/components/comp-1';
    setBreadcrumbEntity('abc-123', 'Erika Mustermann', 'Zahnversicherung');
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Erika Mustermann' })).toHaveAttribute(
      'href',
      '/insured/abc-123',
    );
    expect(screen.getByText('Zahnversicherung')).not.toHaveAttribute('href');
  });

  it('leads from the benefits back to their Tarifbaustein', () => {
    nav.pathname = '/insured/abc-123/components/comp-1/benefits';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Baustein' })).toHaveAttribute(
      'href',
      '/insured/abc-123/components/comp-1',
    );
    expect(screen.getByText('Leistungen')).toBeInTheDocument();
  });

  it('shows "Neue Beiträge" below the contract', () => {
    nav.pathname = '/contracts/abc-123/premiums';
    setBreadcrumbEntity('abc-123', 'Muster-PKV');
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Muster-PKV' })).toBeInTheDocument();
    expect(screen.getByText('Neue Beiträge')).toBeInTheDocument();
  });

  it('shows breadcrumbs for /persons/[id]', () => {
    nav.pathname = '/persons/some-uuid';
    render(Breadcrumbs);
    expect(screen.getByRole('link', { name: 'Personen' })).toBeInTheDocument();
    expect(screen.getByText('Person')).toBeInTheDocument();
  });
});

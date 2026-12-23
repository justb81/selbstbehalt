// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

// The settings page reads SvelteKit's $app/env/public (via the settings
// store) — stub it so the import graph loads under vitest.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

// Shared mock of SvelteKit's $app/state for route components that read it.
const state = vi.hoisted(() => ({
  pathname: '/',
  status: 404,
  error: { message: 'Nicht gefunden' } as { message: string } | null,
  params: { id: 'c-1' } as Record<string, string>,
  routeId: '/',
}));
vi.mock('$app/state', () => ({
  page: {
    get url() {
      return new URL(`http://localhost${state.pathname}`);
    },
    get status() {
      return state.status;
    },
    get error() {
      return state.error;
    },
    get params() {
      return state.params;
    },
    get route() {
      return { id: state.routeId };
    },
  },
}));

import Today from './+page.svelte';
import ErrorPage from './+error.svelte';
import Layout from './+layout.svelte';
import FamilyBrowser from './family/+layout.svelte';
import NewContract from './family/contracts/new/+page@.svelte';
import RefundInvoice from './invoices/[id]/refund/+page@.svelte';
import SubmitInvoice from './invoices/[id]/submit/+page@.svelte';
import NewInvoice from './invoices/new/+page@.svelte';
import InvoiceBrowser from './invoices/+layout.svelte';
import InvoiceDetail from './invoices/[id]/+page.svelte';
import NewPerson from './family/persons/new/+page@.svelte';
import Settings from './settings/+page.svelte';
import Stats from './stats/+page.svelte';

const pages: Array<{ name: string; Component: Component<Record<string, never>>; heading: string }> =
  [
    { name: 'Heute', Component: Today, heading: 'Heute zu tun' },
    { name: 'Neue Person', Component: NewPerson, heading: 'Neue Person' },
    { name: 'Neuer Vertrag', Component: NewContract, heading: 'Neuer Vertrag' },
    { name: 'Rechnung erfassen', Component: NewInvoice, heading: 'Rechnung erfassen' },
    { name: 'Rechnung', Component: InvoiceDetail, heading: 'Rechnung' },
    { name: 'Einreichen', Component: SubmitInvoice, heading: 'Einreichen' },
    { name: 'Abrechnung', Component: RefundInvoice, heading: 'Abrechnung eintragen' },
    { name: 'Auswertung', Component: Stats, heading: 'Auswertung' },
    { name: 'Einstellungen', Component: Settings, heading: 'Einstellungen' },
  ];

describe('route pages (§5.2)', () => {
  it.each(pages)('$name renders its level-1 heading', ({ Component, heading }) => {
    render(Component);
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });
});

describe('invoice layout', () => {
  const children = createRawSnippet(() => ({ render: () => `<h1>Praxis</h1>` }));

  it('is the list page on its own', () => {
    state.params = {};
    render(InvoiceBrowser, {
      props: { children: createRawSnippet(() => ({ render: () => `<i></i>` })) },
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Rechnungen' })).toBeInTheDocument();
  });

  it('is a column beside an opened invoice, which has the page heading', () => {
    state.params = { id: 'inv-1' };
    render(InvoiceBrowser, { props: { children } });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Praxis');
    expect(screen.getByRole('region', { name: 'Rechnungen' })).toHaveClass('hidden', 'lg:block');
  });
});

describe('family layout', () => {
  const children = createRawSnippet(() => ({ render: () => `<i></i>` }));
  const heading = () => screen.getByRole('heading', { level: 1 });

  it('is the list on its own', () => {
    state.params = {};
    state.routeId = '/family';
    render(FamilyBrowser, { props: { children } });
    expect(heading()).toHaveTextContent('Familie');
  });

  it.each([
    ['/family/persons/[id]', 'Person'],
    ['/family/contracts/[id]', 'Vertrag'],
  ])('is a column beside an opened %s, which has the page heading', (routeId, name) => {
    state.params = { id: 'c-1' };
    state.routeId = routeId;
    render(FamilyBrowser, { props: { children } });
    expect(heading()).toHaveTextContent(name);
    expect(screen.getByRole('region', { name: 'Familie' })).toHaveClass('hidden', 'lg:block');
  });

  it('leaves the page to a form', () => {
    state.routeId = '/family/contracts/[id]/premiums';
    render(FamilyBrowser, { props: { children } });
    expect(screen.queryByRole('region', { name: 'Familie' })).not.toBeInTheDocument();
  });
});

describe('root layout', () => {
  it('wraps page content in the app shell', () => {
    const children = createRawSnippet(() => ({ render: () => `<p>Seiteninhalt</p>` }));
    render(Layout, { props: { children } });
    expect(screen.getByRole('link', { name: 'selbstbehalt' })).toBeInTheDocument();
    expect(screen.getByText('Seiteninhalt')).toBeInTheDocument();
  });
});

describe('error page', () => {
  it('renders the status and message', () => {
    state.status = 404;
    state.error = { message: 'Nicht gefunden' };
    render(ErrorPage);
    // ErrorState uses shadcn Alert (role="alert"), not a heading element.
    expect(screen.getByText('Fehler 404')).toBeInTheDocument();
    expect(screen.getByText('Nicht gefunden')).toBeInTheDocument();
  });

  it('falls back to a generic message when none is provided', () => {
    state.status = 500;
    state.error = null;
    render(ErrorPage);
    expect(screen.getByText('Die Seite konnte nicht geladen werden.')).toBeInTheDocument();
  });
});

// Issue #462: die Formulare benutzen ausschließlich shadcn-svelte-Primitiven —
// kein rohes <select>/<textarea>/<input type="checkbox"> und kein handgebautes
// Modal mehr. Switch/Checkbox von bits-ui tragen die passende ARIA-Rolle.
describe('form primitives (issue #462)', () => {
  it('renders the new contract without native select/textarea', () => {
    const { container } = render(NewContract);
    expect(container.querySelector('select')).toBeNull();
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    // Notizen laufen über die shadcn-Textarea, nicht über ein rohes <textarea>.
    expect(container.querySelector('textarea')).toHaveAttribute('data-slot', 'textarea');
    // Vertragsart als shadcn-Select: Trigger-Button zeigt den gewählten Wert.
    expect(screen.getByText('Vollversicherung')).toBeInTheDocument();
  });

  it('renders the Fälligkeits-Hinweise as a labelled Switch', () => {
    const { container } = render(Settings);
    expect(container.querySelector('select')).toBeNull();
    expect(screen.getByRole('switch', { name: 'Fälligkeits-Hinweise' })).toBeInTheDocument();
  });

  it('offers the DB import through a real Button plus an sr-only file input', () => {
    const { container } = render(Settings);
    expect(screen.getByRole('button', { name: 'Backup auswählen …' })).toBeInTheDocument();
    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).toHaveClass('sr-only');
    expect(fileInput).toHaveAccessibleName('Backup-Datei auswählen');
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('$app/state', () => ({
  page: {
    get url() {
      return new URL(`http://localhost${nav.pathname}`);
    },
  },
}));

import BottomNav from './BottomNav.svelte';

describe('BottomNav', () => {
  it('renders the sections and the scan FAB', () => {
    nav.pathname = '/';
    render(BottomNav);
    expect(screen.getByRole('link', { name: 'Heute' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Auswertung' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Rechnung erfassen/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Familie' })).toBeInTheDocument();
  });

  it('marks the home tab active only on the root path', () => {
    nav.pathname = '/';
    render(BottomNav);
    expect(screen.getByRole('link', { name: 'Heute' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Rechnungen' })).not.toHaveAttribute('aria-current');
  });

  it('marks Rechnungen active for invoice sub-routes', () => {
    nav.pathname = '/invoices/new';
    render(BottomNav);
    expect(screen.getByRole('link', { name: 'Rechnungen' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Heute' })).not.toHaveAttribute('aria-current');
  });
});

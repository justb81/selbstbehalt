// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

// Mutable mock of SvelteKit's $app/state page store; tests set `nav.pathname`.
const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('$app/state', () => ({
  page: {
    get url() {
      return new URL(`http://localhost${nav.pathname}`);
    },
  },
}));

import Nav from './Nav.svelte';

/** The names of the links marked as the current section. */
const current = () =>
  screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent?.trim());

describe('Nav', () => {
  it('links to every section and to the scan', () => {
    nav.pathname = '/';
    render(Nav);
    for (const [name, href] of [
      ['Heute', '/'],
      ['Rechnungen', '/invoices'],
      ['Auswertung', '/stats'],
      ['Familie', '/family'],
      ['Erfassen', '/invoices/new'],
    ] as const) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
    }
  });

  it.each([
    ['/', 'Heute'],
    ['/invoices/new', 'Rechnungen'],
    ['/providers/abc-123', 'Rechnungen'],
    ['/billing-services/abc-123', 'Rechnungen'],
    ['/family', 'Familie'],
    ['/family/persons/abc-123', 'Familie'],
    ['/family/contracts/new', 'Familie'],
  ])('on %s the current section is %s', (pathname, section) => {
    nav.pathname = pathname;
    render(Nav);
    expect(current()).toEqual([section]);
  });

  it('marks no section on the settings', () => {
    nav.pathname = '/settings';
    render(Nav);
    expect(current()).toEqual([]);
  });
});

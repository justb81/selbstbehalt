// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contract, Person } from '@selbstbehalt/shared';
import {
  component,
  fixedLadder,
  fullCover,
  insuredPerson,
  premium,
} from '@selbstbehalt/shared/testing';

vi.mock('$app/paths', () => ({
  resolve: (pattern: string, params?: Record<string, string>) =>
    params ? pattern.replace(/\[(\w+)\]/g, (_, k) => params[k] ?? `[${k}]`) : pattern,
}));
// The settings store resolves the API base URL from this env module.
vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));
vi.mock('#lib/api/index.js', () => ({
  api: {
    persons: { list: vi.fn() },
    insured: { listAll: vi.fn() },
    contracts: { list: vi.fn() },
    invoices: { listWithPositions: vi.fn() },
  },
}));

import { api } from '#lib/api/index.js';
import { Family } from '#lib/stores/family.svelte.js';
import FamilyList from './FamilyList.svelte';

const person = (id: string, name: string): Person => ({
  id,
  name,
  birth_date: null,
  created_at: '2026-01-01T00:00:00Z',
});
const contract = (id: string, contract_number: string): Contract => ({
  id,
  policyholder_id: 'p-1',
  insurer_name: 'Muster-PKV',
  contract_number,
  type: 'vollversicherung',
  start_date: '2020-01-01',
  end_date: null,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
});

const HEALTH = component({
  self_retention: 600,
  premiums: premium(400),
  included_benefits: fullCover('ambulant'),
});
const COVER = insuredPerson({
  id: 'ip-1',
  contract_id: 'c-1',
  person_id: 'p-1',
  start_date: '2020-01-01',
  components: [HEALTH],
});

const failed = () => Promise.reject(new Error('weg'));

async function show(openId: string | null = null) {
  const family = new Family(new Date(2026, 5, 15));
  await family.load();
  render(FamilyList, { props: { family, openId } });
}

/** `formatEur` separates the unit with a no-break space. */
const textOf = (element: HTMLElement) =>
  (element.textContent ?? '').replaceAll('\u00a0', ' ').replace(/\s+/g, ' ').trim();
const personLink = (name: RegExp) => screen.getByRole('link', { name });

describe('FamilyList', () => {
  beforeEach(() => {
    vi.mocked(api.persons.list).mockResolvedValue([person('p-1', 'Paul Muster')]);
    vi.mocked(api.insured.listAll).mockResolvedValue([COVER]);
    vi.mocked(api.contracts.list).mockResolvedValue([contract('c-1', 'A-1')]);
    vi.mocked(api.invoices.listWithPositions).mockResolvedValue([]);
  });

  it('says it is loading before anything has arrived', () => {
    render(FamilyList, { props: { family: new Family(new Date(2026, 5, 15)), openId: null } });
    expect(screen.getByText('Familie wird geladen …')).toBeInTheDocument();
  });

  it('shows cover, premium and year of a person', async () => {
    await show();
    expect(textOf(personLink(/^Paul/))).toBe(
      'Paul Kranken 400,00 € 0,00 € gesammelt lohnt ab 600,00 €',
    );
  });

  it('invites to take in the first person', async () => {
    vi.mocked(api.persons.list).mockResolvedValue([]);
    vi.mocked(api.insured.listAll).mockResolvedValue([]);
    vi.mocked(api.contracts.list).mockResolvedValue([]);
    await show();
    expect(screen.getByRole('link', { name: 'Erste Person aufnehmen' })).toHaveAttribute(
      'href',
      '/family/persons/new',
    );
  });

  it('claims nothing about the insurance while it is unknown', async () => {
    vi.mocked(api.insured.listAll).mockImplementation(failed);
    await show();
    expect(textOf(personLink(/^Paul/))).toBe('Paul —');
    expect(textOf(personLink(/^Muster-PKV/))).toBe('Muster-PKV —');
    expect(screen.queryByText(/im Monat/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Die Versicherungen konnten nicht geladen werden/)).toBeVisible();
  });

  it('leaves out the year when the invoices are missing, and catches up on a retry', async () => {
    vi.mocked(api.invoices.listWithPositions).mockImplementationOnce(failed);
    await show();
    expect(textOf(personLink(/^Paul/))).toBe('Paul Kranken 400,00 €');

    await userEvent.click(screen.getByRole('button', { name: /erneut/i }));
    expect(await screen.findByText(/^lohnt ab/)).toBeInTheDocument();
    expect(screen.queryByText(/^Die Rechnungen konnten nicht/)).not.toBeInTheDocument();
  });

  it('asks for a retry when the persons did not load', async () => {
    vi.mocked(api.persons.list).mockImplementationOnce(failed);
    await show();
    await userEvent.click(screen.getByRole('button', { name: /erneut/i }));
    expect(await screen.findByRole('link', { name: /^Paul/ })).toBeInTheDocument();
  });

  it('tells two contracts with one insurer apart, and marks the opened one', async () => {
    vi.mocked(api.contracts.list).mockResolvedValue([
      contract('c-1', 'A-1'),
      contract('c-2', 'B-2'),
    ]);
    vi.mocked(api.insured.listAll).mockResolvedValue([
      COVER,
      { ...COVER, id: 'ip-2', contract_id: 'c-2', bre_structure: fixedLadder('2025-01-01', 100) },
    ]);
    await show('c-2');
    expect(personLink(/^Muster-PKV A-1/)).not.toHaveAttribute('aria-current');
    expect(personLink(/^Muster-PKV B-2/)).toHaveAttribute('aria-current', 'page');
    // Both have a Selbstbehalt, so each has a line of its own and says whose it is.
    expect(textOf(personLink(/^Paul/)).match(/Muster-PKV/g)).toHaveLength(2);
  });

  it('names what is missing before a reimbursement can be calculated', async () => {
    vi.mocked(api.insured.listAll).mockResolvedValue([
      { ...COVER, components: [{ ...HEALTH, included_benefits: null }] },
    ]);
    vi.mocked(api.persons.list).mockResolvedValue([
      person('p-1', 'Paul Muster'),
      person('p-2', 'Ben Muster'),
    ]);
    await show();
    expect(textOf(personLink(/^Paul/))).toBe('Paul Kranken 400,00 € Leistungen fehlen noch');
    expect(textOf(personLink(/^Ben/))).toBe('Ben Nicht versichert');
  });
});

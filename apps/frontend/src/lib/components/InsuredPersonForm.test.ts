// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { insuredPerson } from '@selbstbehalt/shared/testing';
import type { Contract, Person } from '@selbstbehalt/shared';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('svelte-sonner', () => ({ toast }));

vi.mock('#lib/api/index.js', () => ({
  api: { insured: { create: vi.fn() } },
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public readonly status: number = 0,
    ) {
      super(message);
    }
  },
}));

import InsuredPersonForm from './InsuredPersonForm.svelte';
import { api } from '#lib/api/index.js';

const PERSONS: Person[] = [
  { id: 'p-1', name: 'Anna Muster', birth_date: '1985-04-12', created_at: '2020-01-01' },
  { id: 'p-2', name: 'Ben Muster', birth_date: null, created_at: '2020-01-01' },
];

const CONTRACT: Contract = {
  id: 'c-1',
  policyholder_id: 'p-1',
  insurer_name: 'Muster-PKV',
  contract_number: null,
  type: 'vollversicherung',
  start_date: '2024-01-01',
  end_date: null,
  notes: null,
  created_at: '2024-01-01T00:00:00Z',
};

const INSURED = insuredPerson({ contract_id: 'c-1', person_id: 'p-2', person_name: 'Ben Muster' });

function setup() {
  const onsaved = vi.fn();
  const oncancel = vi.fn();
  render(InsuredPersonForm, {
    props: { contract: CONTRACT, persons: PERSONS, onsaved, oncancel },
  });
  return { onsaved, oncancel };
}

describe('InsuredPersonForm', () => {
  beforeEach(() => {
    vi.mocked(api.insured.create).mockReset();
    toast.mockClear();
  });

  it('labels every field and focuses the person picker on mount', async () => {
    setup();
    expect(screen.getByText('Person aufnehmen')).toBeInTheDocument();
    expect(screen.getByLabelText('KVNR')).toBeInTheDocument();
    const component = within(screen.getByRole('group', { name: 'Erster Baustein' }));
    expect(component.getByLabelText('Art')).toBeInTheDocument();
    expect(component.getByLabelText('Tarif')).toBeInTheDocument();
    expect(component.getByLabelText(/^Beitrag im Monat/)).toBeInTheDocument();
    expect(component.getByLabelText('Selbstbehalt im Jahr (€)')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Versichert seit/)).toHaveValue('2024-01-01');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('combobox', { name: /Person/ }));
    });
  });

  it('refuses to save without a person', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByLabelText(/^Beitrag im Monat/), '480');
    await user.click(screen.getByRole('button', { name: 'Aufnehmen' }));
    expect(await screen.findByText('Bitte eine Person auswählen.')).toBeInTheDocument();
    expect(api.insured.create).not.toHaveBeenCalled();
  });

  it('creates the insured person together with her first Baustein', async () => {
    const user = userEvent.setup();
    vi.mocked(api.insured.create).mockResolvedValue(INSURED);
    const { onsaved } = setup();

    // Typing the name on the closed picker selects it; its list is not rendered in jsdom.
    screen.getByRole('combobox', { name: /Person/ }).focus();
    await user.keyboard('Ben');
    await user.type(screen.getByLabelText('Tarif'), 'Komfort');
    await user.type(screen.getByLabelText('Selbstbehalt im Jahr (€)'), '600');
    await user.type(screen.getByLabelText(/^Beitrag im Monat/), '480.5');
    await user.click(screen.getByRole('button', { name: 'Aufnehmen' }));

    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(INSURED));
    expect(api.insured.create).toHaveBeenCalledWith(
      'c-1',
      expect.objectContaining({
        person_id: 'p-2',
        components: [
          {
            kind: 'kranken',
            tariff_name: 'Komfort',
            self_retention: 600,
            bre_relevant: true,
            // Usually insured since the contract began.
            premiums: [{ valid_from: '2024-01-01', monthly_premium: 480.5 }],
          },
        ],
      }),
    );
  });

  it('surfaces a failing save without losing the form', async () => {
    const user = userEvent.setup();
    vi.mocked(api.insured.create).mockRejectedValue(new Error('Server nicht erreichbar'));
    const { onsaved } = setup();

    screen.getByRole('combobox', { name: /Person/ }).focus();
    await user.keyboard('Ben');
    await user.type(screen.getByLabelText('KVNR'), 'A123456789');
    await user.type(screen.getByLabelText(/^Beitrag im Monat/), '480');
    await user.click(screen.getByRole('button', { name: 'Aufnehmen' }));

    expect(await screen.findByText('Server nicht erreichbar')).toBeInTheDocument();
    expect(onsaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText('KVNR')).toHaveValue('A123456789');
  });

  it('cancels without saving', async () => {
    const user = userEvent.setup();
    const { oncancel } = setup();
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(oncancel).toHaveBeenCalledTimes(1);
    expect(api.insured.create).not.toHaveBeenCalled();
  });
});

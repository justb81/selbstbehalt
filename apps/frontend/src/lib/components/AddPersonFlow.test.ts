// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { Contract, Person } from '@selbstbehalt/shared';
import { component, insuredPerson, premium } from '@selbstbehalt/shared/testing';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api, ApiError } from '#lib/api/index.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import { Family } from '#lib/stores/family.svelte.js';
import { NEW } from '#lib/utils/add-person.js';
import AddPersonFlow from './AddPersonFlow.svelte';

vi.mock('#lib/api/index.js', async () => ({
  ...(await vi.importActual('#lib/api/errors.js')),
  api: {
    health: vi.fn(),
    persons: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    contracts: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
    insured: { listAll: vi.fn(), create: vi.fn() },
    invoices: { listWithPositions: vi.fn() },
  },
}));

const person = (id: string, name: string, birth_date: string | null): Person => ({
  id,
  name,
  birth_date,
  created_at: '2026-01-01T00:00:00Z',
});
const CONTRACT: Contract = {
  id: 'family',
  policyholder_id: 'anna',
  insurer_name: 'Musterkranken AG',
  contract_number: null,
  type: 'vollversicherung',
  start_date: '2020-01-01',
  end_date: null,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
};
const ANNA = person('anna', 'Anna Berger', '1985-03-12');
const THOMAS = person('thomas', 'Thomas Berger', '1982-11-30');

const queued = () =>
  new OfflineQueuedError({ id: 1, method: 'POST', path: '', body: null } as never);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.persons.list).mockResolvedValue([ANNA, THOMAS]);
  vi.mocked(api.contracts.list).mockResolvedValue([CONTRACT]);
  vi.mocked(api.insured.listAll).mockResolvedValue([
    insuredPerson({
      id: 'ip-anna',
      contract_id: 'family',
      person_id: 'anna',
      components: [component({ kind: 'kranken', self_retention: 600, premiums: premium(400) })],
    }),
  ]);
  vi.mocked(api.invoices.listWithPositions).mockResolvedValue([]);
  vi.mocked(api.persons.create).mockImplementation(({ name }) =>
    Promise.resolve(person(`new ${name}`, name, null)),
  );
  vi.mocked(api.contracts.create).mockResolvedValue({ ...CONTRACT, id: 'new contract' });
});

async function setup(given: { personId?: string; contractId?: string } = {}) {
  const family = new Family(new Date(2026, 5, 15));
  await family.load();
  const onSaved = vi.fn();
  const onQueued = vi.fn();
  const goTo = (step: number) => view.rerender({ step });
  const view = render(AddPersonFlow, {
    props: {
      family,
      ...given,
      step: 0,
      cancelHref: '/family',
      onStep: (step: number) => void goTo(step),
      onBack: () => void goTo(0),
      onSaved,
      onQueued,
    },
  });
  return { onSaved, onQueued, unmount: view.unmount, goTo };
}

const heading = () => screen.getByRole('heading', { level: 1 }).textContent!.trim();
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const type = (label: string | RegExp, value: string) =>
  userEvent.type(screen.getByLabelText(label), value);
const insuredBody = () => vi.mocked(api.insured.create).mock.lastCall;

describe('AddPersonFlow', () => {
  it('takes someone new into the contract of the family', async () => {
    const { onSaved } = await setup();
    expect(heading()).toBe('Wer ist neu dabei?');
    expect(screen.getByText('Schritt 1 von 3')).toBeInTheDocument();
    await type('Name', 'Ben Berger');
    await type('Geburtsdatum', '2026-02-12');
    await press('Weiter');

    expect(heading()).toBe('Wo ist Ben versichert?');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    // The only contract is the likely one.
    expect(button(/^Musterkranken AG Wie Anna$/)).toHaveAttribute('aria-pressed', 'true');
    await press('Weiter');

    expect(heading()).toBe('Welche Bausteine hat Ben?');
    expect(button('Anna')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Versichert seit')).toHaveValue('2026-02-12');
    const cost = screen.getByLabelText('Kranken: Beitrag im Monat in Euro');
    await userEvent.clear(cost);
    await userEvent.type(cost, '178.9');
    await press('Ben aufnehmen');

    expect(api.persons.create).toHaveBeenCalledWith({
      name: 'Ben Berger',
      birth_date: '2026-02-12',
    });
    expect(api.contracts.create).not.toHaveBeenCalled();
    expect(insuredBody()).toEqual([
      'family',
      expect.objectContaining({
        person_id: 'new Ben Berger',
        start_date: '2026-02-12',
        components: [
          expect.objectContaining({
            self_retention: 600,
            premiums: premium(178.9, '2026-02-12'),
          }),
        ],
      }),
    ]);
    expect(onSaved).toHaveBeenCalledWith('new Ben Berger', 'Ben');
  });

  it('names one problem at a time and puts the focus there', async () => {
    await setup();
    await press('Weiter');
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(
      'Bitte einen Namen eingeben.',
    );
    await type('Name', 'Ben Berger');
    expect(screen.queryByText('Bitte einen Namen eingeben.')).not.toBeInTheDocument();
  });

  it('points to someone of the same name', async () => {
    await setup();
    await type('Name', 'thomas berger');
    expect(screen.getByRole('link', { name: 'Weitere Versicherung für Thomas' })).toHaveAttribute(
      'href',
      '/family/new?person=thomas',
    );
  });

  it('asks only for the components when person and contract are known', async () => {
    const { onSaved } = await setup({ personId: 'thomas', contractId: 'family' });
    expect(heading()).toBe('Welche Bausteine hat Thomas?');
    expect(screen.queryByText(/^Schritt/)).not.toBeInTheDocument();
    await press('Thomas aufnehmen');
    expect(api.persons.create).not.toHaveBeenCalled();
    // One request alone could also wait for the connection.
    expect(api.health).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith('thomas', 'Thomas');
  });

  it('offers those of the family who are not on the contract', async () => {
    await setup({ contractId: 'family' });
    expect(heading()).toBe('Wer ist versichert?');
    expect(screen.queryByRole('button', { name: /^Anna/ })).not.toBeInTheDocument();
    await press('Weiter');
    expect(screen.getByText('Bitte auswählen, wer versichert ist.')).toBeInTheDocument();
    await press(/^Thomas Berger/);
    await press('Weiter');
    expect(heading()).toBe('Welche Bausteine hat Thomas?');
    expect(screen.getByText('Schritt 2 von 2')).toBeInTheDocument();
  });

  it('enters a new contract with a holder who is not insured', async () => {
    const { onSaved } = await setup({ contractId: NEW });
    await press(/^Jemand Neues/);
    await type('Name', 'Ben Berger');
    await press('Weiter');
    // Nothing to choose from: it is a new contract that is wanted.
    expect(screen.queryByRole('button', { name: /^Musterkranken/ })).not.toBeInTheDocument();
    await type('Versicherer', 'Neue Kasse');
    expect(button('Ben')).toHaveAttribute('aria-pressed', 'true');
    await press('Jemand anderes');
    await type('Name des Versicherungsnehmers', 'Eva Berger');
    await press('Zusatztarif');
    await press('Weiter');

    await press('Ben aufnehmen');
    expect(screen.getByText('Bitte mindestens einen Baustein auswählen.')).toBeInTheDocument();
    await press('+ Zahn');
    await type('Zahn: Beitrag im Monat in Euro', '25');
    await type(/^Tarif/, 'Dent');
    await type('Versichert seit', '2026-03-01');
    await press('Ben aufnehmen');

    expect(api.contracts.create).toHaveBeenCalledWith({
      policyholder_id: 'new Eva Berger',
      insurer_name: 'Neue Kasse',
      contract_number: null,
      type: 'zusatztarif',
      start_date: '2026-03-01',
    });
    expect(insuredBody()).toEqual([
      'new contract',
      expect.objectContaining({
        person_id: 'new Ben Berger',
        components: [expect.objectContaining({ kind: 'zahn', tariff_name: 'Dent' })],
      }),
    ]);
    expect(onSaved).toHaveBeenCalled();
  });

  it('keeps the answers on the way back, and starts the components anew for others', async () => {
    const { goTo } = await setup({ personId: 'thomas' });
    await press('Weiter');
    await press('Niemand');
    expect(screen.getByLabelText('Pflege: Beitrag im Monat in Euro')).toHaveValue(null);

    await press('Zurück');
    expect(heading()).toBe('Wo ist Thomas versichert?');
    await press('Weiter');
    expect(button('Niemand')).toHaveAttribute('aria-pressed', 'true');

    await goTo(0);
    await press(/^Neuer Vertrag/);
    await type('Versicherer', 'Neue Kasse');
    await press('Weiter');
    expect(screen.queryByRole('button', { name: 'Niemand' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Versichert seit')).toHaveValue('');
  });

  it('does not show a step that was not reached', async () => {
    const { goTo } = await setup();
    await goTo(2);
    expect(heading()).toBe('Wer ist neu dabei?');
  });

  describe('when something goes wrong', () => {
    async function upToSaving() {
      const view = await setup();
      await type('Name', 'Ben Berger');
      await press('Weiter');
      await press('Weiter');
      return view;
    }

    it('stores nothing without a connection to the server', async () => {
      vi.mocked(api.health).mockRejectedValue(new ApiError('Server nicht erreichbar.', 0));
      await upToSaving();
      await press('Ben aufnehmen');
      expect(screen.getByText('Server nicht erreichbar.')).toBeInTheDocument();
      expect(api.persons.create).not.toHaveBeenCalled();
      expect(button('Ben aufnehmen')).toBeEnabled();
    });

    it('goes on where it stopped instead of creating the person twice', async () => {
      vi.mocked(api.insured.create).mockRejectedValueOnce(new ApiError('Fehlgeschlagen.', 500));
      const { onSaved } = await upToSaving();
      await press('Ben aufnehmen');
      expect(screen.getByText('Fehlgeschlagen.')).toBeInTheDocument();
      await press('Ben aufnehmen');
      expect(api.persons.create).toHaveBeenCalledTimes(1);
      expect(api.persons.update).toHaveBeenCalledWith('new Ben Berger', {
        name: 'Ben Berger',
        birth_date: null,
      });
      expect(onSaved).toHaveBeenCalledWith('new Ben Berger', 'Ben');
    });

    it('does not create contract and holder twice either', async () => {
      vi.mocked(api.insured.create).mockRejectedValueOnce(new ApiError('Fehlgeschlagen.', 500));
      await setup({ personId: 'thomas', contractId: NEW });
      await type('Versicherer', 'Neue Kasse');
      await press('Jemand anderes');
      await type('Name des Versicherungsnehmers', 'Eva Berger');
      await press('Weiter');
      await type('Kranken: Beitrag im Monat in Euro', '300');
      await type('Pflege: Beitrag im Monat in Euro', '40');
      await type('Versichert seit', '2026-03-01');
      await press('Thomas aufnehmen');
      await press('Thomas aufnehmen');
      expect(api.persons.create).toHaveBeenCalledTimes(1);
      expect(api.contracts.create).toHaveBeenCalledTimes(1);
      expect(api.persons.update).toHaveBeenCalledWith('new Eva Berger', { name: 'Eva Berger' });
      expect(api.contracts.update).toHaveBeenCalledWith('new contract', expect.anything());
      expect(api.insured.create).toHaveBeenCalledTimes(2);
    });

    it('lets the family know about a person who was stored before it was given up', async () => {
      vi.mocked(api.insured.create).mockRejectedValue(new ApiError('Fehlgeschlagen.', 500));
      const { unmount } = await upToSaving();
      await press('Ben aufnehmen');
      expect(api.persons.list).toHaveBeenCalledTimes(1);
      unmount();
      expect(api.persons.list).toHaveBeenCalledTimes(2);
    });

    it('leaves with what waits for the connection', async () => {
      vi.mocked(api.insured.create).mockRejectedValue(queued());
      const { onQueued, onSaved } = await setup({ personId: 'thomas' });
      await press('Weiter');
      await press('Thomas aufnehmen');
      expect(onQueued).toHaveBeenCalledWith(expect.stringMatching(/^Offline/), 'thomas');
      expect(onSaved).not.toHaveBeenCalled();
    });
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

import { api } from '#lib/api/index.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import PersonEditDialog from './PersonEditDialog.svelte';

function setup() {
  const update = vi.spyOn(api.persons, 'update');
  const props = { onSaved: vi.fn(), onQueued: vi.fn(), onClose: vi.fn() };
  render(PersonEditDialog, {
    props: { person: { id: 'p-1', name: 'Mia Muster', birthDate: '2018-05-04' }, ...props },
  });
  return { update, ...props };
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

describe('PersonEditDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('saves the name without spaces around it', async () => {
    const { update, onSaved, onClose } = setup();
    update.mockResolvedValue({} as never);
    await userEvent.type(screen.getByLabelText('Name'), '-Beispiel ');
    await save();
    expect(update).toHaveBeenCalledWith('p-1', {
      name: 'Mia Muster-Beispiel',
      birth_date: '2018-05-04',
    });
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('insists on a name', async () => {
    const { update } = setup();
    await userEvent.clear(screen.getByLabelText('Name'));
    await save();
    expect(screen.getByText('Bitte einen Namen eingeben.')).toBeVisible();
    expect(update).not.toHaveBeenCalled();
  });

  it('stays open with the reason when saving fails', async () => {
    const { update, onClose } = setup();
    update.mockRejectedValue(new Error('Server sagt nein.'));
    await save();
    expect(await screen.findByText('Server sagt nein.')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes offline, because the change is stored for later', async () => {
    const { update, onSaved, onQueued, onClose } = setup();
    update.mockRejectedValue(new OfflineQueuedError({} as never));
    await save();
    expect(onQueued).toHaveBeenCalledWith(expect.stringContaining('gespeichert'));
    expect(onClose).toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

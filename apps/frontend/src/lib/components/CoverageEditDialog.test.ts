// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insuredPerson } from '@selbstbehalt/shared/testing';

vi.mock('$app/env/public', () => ({ PUBLIC_API_URL: undefined }));

import { api } from '#lib/api/index.js';
import { OfflineQueuedError } from '#lib/offline/index.js';
import CoverageEditDialog from './CoverageEditDialog.svelte';

function setup() {
  const update = vi.spyOn(api.insured, 'update');
  const props = { onSaved: vi.fn(), onQueued: vi.fn(), onClose: vi.fn() };
  const insured = insuredPerson({
    id: 'ip-1',
    person_name: 'Mia Muster',
    kvnr: 'A123456789',
    start_date: '2020-01-01',
  });
  render(CoverageEditDialog, { props: { insured, insurer: 'Muster-PKV', ...props } });
  return { update, ...props };
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

describe('CoverageEditDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says whose cover it is and stores an emptied field as unknown', async () => {
    const { update, onSaved, onClose } = setup();
    update.mockResolvedValue({} as never);
    expect(screen.getByText('Mia Muster bei Muster-PKV')).toBeVisible();
    await userEvent.clear(screen.getByLabelText('Versichertennummer'));
    await userEvent.type(screen.getByLabelText('Notizen'), ' Tarif bleibt ');
    await save();
    expect(update).toHaveBeenCalledWith('ip-1', {
      kvnr: null,
      start_date: '2020-01-01',
      end_date: null,
      notes: 'Tarif bleibt',
    });
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open with the reason when saving fails', async () => {
    const { update, onClose } = setup();
    update.mockRejectedValue(new Error('Diese KVNR gibt es schon.'));
    await save();
    expect(await screen.findByText('Diese KVNR gibt es schon.')).toBeVisible();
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

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import ConfirmDialog from './ConfirmDialog.svelte';

const props = (overrides: Record<string, unknown> = {}) => ({
  open: true,
  title: 'Person löschen?',
  description: 'Wirklich löschen?',
  onConfirm: vi.fn(),
  ...overrides,
});

describe('ConfirmDialog', () => {
  it('moves focus into the dialog', async () => {
    render(ConfirmDialog, { props: props() });
    const dialog = await screen.findByRole('alertdialog', { name: 'Person löschen?' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it('confirms without closing itself', async () => {
    const onConfirm = vi.fn();
    render(ConfirmDialog, { props: props({ onConfirm }) });
    await fireEvent.click(await screen.findByRole('button', { name: 'Ja, löschen' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it.each(['Abbrechen', 'Escape'])('closes and resets the error via %s', async (way) => {
    const onOpenChange = vi.fn();
    const resetError = vi.fn();
    render(ConfirmDialog, {
      props: {
        ...props({ onOpenChange }),
        // Accessor pair = what `bind:error` in a caller compiles to.
        get error() {
          return 'Server nicht erreichbar.';
        },
        set error(value: string | null) {
          resetError(value);
        },
      },
    });
    expect(await screen.findByText('Server nicht erreichbar.')).toBeInTheDocument();

    if (way === 'Escape') {
      await fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    } else {
      await fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    }
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(resetError).toHaveBeenCalledWith(null);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows the busy label and disables the confirm button while busy', async () => {
    render(ConfirmDialog, {
      props: props({ busy: true, cancelDisabled: true }),
    });
    expect(await screen.findByRole('button', { name: 'Wird gelöscht …' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Abbrechen' })).toBeDisabled();
  });
});

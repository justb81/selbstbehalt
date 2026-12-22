// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { copyFieldText } from './copy-text.js';

const execCommand = vi.fn();
let field: HTMLTextAreaElement;

function stubClipboard(clipboard: Partial<Clipboard> | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
}

beforeEach(() => {
  execCommand.mockReset().mockReturnValue(true);
  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
  field = document.body.appendChild(document.createElement('textarea'));
  field.value = 'Sehr geehrte Damen und Herren';
});

afterEach(() => {
  field.remove();
  stubClipboard(undefined);
});

describe('copyFieldText', () => {
  it('uses the clipboard API where it exists', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });
    expect(await copyFieldText(field)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(field.value);
    expect(execCommand).not.toHaveBeenCalled();
  });

  it('copies the selection without a secure context (plain HTTP)', async () => {
    stubClipboard(undefined);
    expect(await copyFieldText(field)).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(field.selectionEnd).toBe(field.value.length);
  });

  it('leaves the text selected and reports failure when copying is refused', async () => {
    stubClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    execCommand.mockReturnValue(false);
    expect(await copyFieldText(field)).toBe(false);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });
});

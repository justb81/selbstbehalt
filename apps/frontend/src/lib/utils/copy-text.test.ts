// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { copyFieldText, copyShownText } from './copy-text.js';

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

describe('copyShownText', () => {
  let shown: HTMLElement;
  beforeEach(() => {
    shown = document.body.appendChild(document.createElement('span'));
    shown.textContent = 'DE89 3704 0044 0532 0130 00';
  });
  afterEach(() => shown.remove());

  it('copies the plain value', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });
    expect(await copyShownText(shown, 'DE89370400440532013000')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('DE89370400440532013000');
  });

  it('marks what is shown when only a selection can be copied', async () => {
    stubClipboard(undefined);
    expect(await copyShownText(shown, 'DE89370400440532013000')).toBe(true);
    expect(getSelection()?.toString()).toBe(shown.textContent);
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Copies a text to the clipboard and reports whether that worked.
 *
 * `navigator.clipboard` only exists in a secure context, and a self-hosted instance
 * is often reached over plain HTTP in the home network. There `select` marks the text on
 * the page and it is copied the old way; if even that is refused, the selection stays, so
 * the user can copy by hand.
 */
async function copyText(text: string, select: () => void): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied — try the selection instead.
    }
  }
  select();
  return document.execCommand('copy');
}

/** Copies what stands in a field. */
export const copyFieldText = (field: HTMLTextAreaElement): Promise<boolean> =>
  copyText(field.value, () => {
    field.focus();
    field.select();
  });

/** Copies `text`, which `element` shows, maybe with blanks for reading. */
export const copyShownText = (element: HTMLElement, text: string): Promise<boolean> =>
  copyText(text, () => getSelection()?.selectAllChildren(element));

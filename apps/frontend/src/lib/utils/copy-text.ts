// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Copies the text of a field to the clipboard and reports whether that worked.
 *
 * `navigator.clipboard` only exists in a secure context, and a self-hosted instance
 * is often reached over plain HTTP in the home network. There the field is selected
 * and copied the old way; if even that is refused, the selection stays, so the user
 * can copy by hand.
 */
export async function copyFieldText(field: HTMLTextAreaElement): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(field.value);
      return true;
    } catch {
      // Permission denied — try the selection instead.
    }
  }
  field.focus();
  field.select();
  return document.execCommand('copy');
}

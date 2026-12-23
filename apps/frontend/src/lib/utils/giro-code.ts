// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The GiroCode of a transfer (docs/architecture.md §5.5): a QR code after EPC069-12 that a
// bank app turns into a filled-in transfer. It is made on the device; no data leaves it.
// https://www.europeanpaymentscouncil.eu/document-library/guidance-documents/quick-response-code-guidelines-enable-data-capture-initiation

import { encode } from 'uqr';

import type { Transfer } from './transfer.js';

/** The standard allows no code beyond version 13, which holds 331 bytes at level M. */
const MAX_BYTES = 331;
const MAX_VERSION = 13;
const MAX_PAYEE = 70;
const MAX_REFERENCE = 140;

/** Pixels per module: large enough for a bank app to read the saved picture. */
const PIXELS_PER_MODULE = 12;

const singleLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The content of the code, one element per line. */
export function giroCodePayload({ payee, iban, amount, reference }: Transfer): string {
  const payload = (text: string) =>
    [
      'BCD',
      '002', // version: the BIC may be left out
      '1', // UTF-8
      'SCT',
      '', // BIC
      singleLine(payee).slice(0, MAX_PAYEE).trim(),
      iban,
      `EUR${amount.toFixed(2)}`,
      '', // purpose
      '', // structured reference
      text,
    ].join('\n');
  const byteLength = (text: string) => new TextEncoder().encode(text).length;

  let text = singleLine(reference).slice(0, MAX_REFERENCE).trim();
  while (byteLength(payload(text)) > MAX_BYTES) text = text.slice(0, -1);
  return payload(text);
}

/** The modules of the code row by row, with the blank border a scanner needs. */
export function giroCodeModules(transfer: Transfer): boolean[][] {
  return encode(giroCodePayload(transfer), {
    ecc: 'M',
    boostEcc: false,
    maxVersion: MAX_VERSION,
    border: 4,
  }).data;
}

/** The dark modules as one SVG path, a unit square each. */
export const modulesPath = (modules: boolean[][]): string =>
  modules.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('');

/** The code as a picture to share with the bank app or to save. */
export function giroCodePicture(modules: boolean[][]): File {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = modules.length * PIXELS_PER_MODULE;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      context.fillRect(
        x * PIXELS_PER_MODULE,
        y * PIXELS_PER_MODULE,
        PIXELS_PER_MODULE,
        PIXELS_PER_MODULE,
      );
    }),
  );
  // Synchronous on purpose: sharing is only allowed directly after a tap.
  const base64 = canvas.toDataURL('image/png').split(',')[1]!;
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return new File([bytes], 'GiroCode.png', { type: 'image/png' });
}

/** Whether this device can hand a picture to another app. */
export function canSharePicture(): boolean {
  const probe = new File([], 'GiroCode.png', { type: 'image/png' });
  return navigator.canShare?.({ files: [probe] }) ?? false;
}

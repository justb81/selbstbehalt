// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canSharePicture,
  giroCodeModules,
  giroCodePayload,
  giroCodePicture,
  modulesPath,
} from './giro-code.js';

const TRANSFER = {
  payee: 'Muster-Abrechnung GmbH',
  iban: 'DE89370400440532013000',
  amount: 2140,
  reference: 'KP-7104',
};

describe('giroCodePayload', () => {
  it('has one element per line, in the order of the standard', () => {
    expect(giroCodePayload(TRANSFER).split('\n')).toEqual([
      'BCD',
      '002',
      '1',
      'SCT',
      '',
      'Muster-Abrechnung GmbH',
      'DE89370400440532013000',
      'EUR2140.00',
      '',
      '',
      'KP-7104',
    ]);
  });

  it('writes cents with a point and keeps line breaks out of the elements', () => {
    const lines = giroCodePayload({
      ...TRANSFER,
      amount: 185.9,
      payee: 'Klinik\nam Park ',
      reference: 'KP 7104\nAnna',
    }).split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[5]).toBe('Klinik am Park');
    expect(lines[7]).toBe('EUR185.90');
    expect(lines[10]).toBe('KP 7104 Anna');
  });

  it('stays within the length of the standard, counting umlauts twice', () => {
    const payload = giroCodePayload({
      ...TRANSFER,
      payee: 'Ä'.repeat(90),
      reference: 'ü'.repeat(200),
    });
    expect(new TextEncoder().encode(payload).length).toBeLessThanOrEqual(331);
    expect(payload.split('\n')[5]).toHaveLength(70);
    // Still fits a code of the largest version allowed: 69 modules and the border.
    expect(giroCodeModules({ ...TRANSFER, payee: 'Ä'.repeat(90) }).length).toBeLessThanOrEqual(77);
  });
});

describe('the picture of the code', () => {
  afterEach(() => vi.restoreAllMocks());

  it('leaves the border blank and draws every dark module once', () => {
    const modules = giroCodeModules(TRANSFER);
    expect(modules.slice(0, 4).flat()).not.toContain(true);
    expect(modules[4]!.slice(4, 11)).toEqual(Array(7).fill(true));
    expect(modulesPath(modules).match(/M/g)).toHaveLength(modules.flat().filter(Boolean).length);
    expect(modulesPath([[false, true]])).toBe('M1 0h1v1h-1z');
  });

  it('becomes a PNG file on white ground', async () => {
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect,
    } as unknown as RenderingContext);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      `data:image/png;base64,${btoa('png')}`,
    );
    const file = giroCodePicture([[false, true]]);
    expect(file).toMatchObject({ name: 'GiroCode.png', type: 'image/png', size: 3 });
    expect(fillRect.mock.calls).toEqual([
      [0, 0, 12, 12],
      [12, 0, 12, 12],
    ]);
  });
});

describe('canSharePicture', () => {
  const stub = (canShare: unknown) =>
    Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
  afterEach(() => stub(undefined));

  it('asks the device with a picture', () => {
    stub(({ files }: ShareData) => files?.[0]?.type === 'image/png');
    expect(canSharePicture()).toBe(true);
    stub(() => false);
    expect(canSharePicture()).toBe(false);
  });

  it('says no where sharing does not exist, as over plain HTTP', () => {
    stub(undefined);
    expect(canSharePicture()).toBe(false);
  });
});

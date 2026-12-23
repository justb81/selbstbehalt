// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { formatIban, isValidIban, normalizeIban } from './iban.js';

describe('isValidIban', () => {
  it.each([
    'DE89370400440532013000',
    'DE02120300000000202051',
    'AT611904300234573201',
    'CH9300762011623852957',
    'NL91ABNA0417164300',
    'GB29NWBK60161331926819',
    'MT84MALT011000012345MTLCAST001S',
  ])('accepts %s', (iban) => {
    expect(isValidIban(iban)).toBe(true);
  });

  it.each([
    ['a wrong digit', 'DE89370400440532013001'],
    ['two digits swapped', 'DE89370400440532031000'],
    ['a digit missing', 'DE8937040044053201300'],
    ['a digit too many', 'DE893704004405320130000'],
    ['the length of another country', 'AT89370400440532013000'],
    ['a country outside the SEPA area', 'TR330006100519786457841326'],
    ['blanks', 'DE89 3704 0044 0532 0130 00'],
    ['nothing', ''],
  ])('refuses %s', (_case, iban) => {
    expect(isValidIban(iban)).toBe(false);
  });
});

it('stores an IBAN without blanks and prints it in groups', () => {
  expect(normalizeIban(' de89 3704 0044\u00a00532 0130 00 ')).toBe('DE89370400440532013000');
  expect(formatIban('DE89370400440532013000')).toBe('DE89 3704 0044 0532 0130 00');
  expect(formatIban('NO9386011117947')).toBe('NO93 8601 1117 947');
  expect(formatIban('AT611904300234573201')).toBe('AT61 1904 3002 3457 3201');
});

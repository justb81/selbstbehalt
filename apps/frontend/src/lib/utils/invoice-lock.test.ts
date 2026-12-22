// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { describeInvoiceLock, takeBackLabel } from './invoice-lock';

const status = (payment: 'offen' | 'bezahlt', submission: string) =>
  ({ payment, submission }) as Parameters<typeof describeInvoiceLock>[0];

describe('describeInvoiceLock', () => {
  it('is null while everything is editable', () => {
    expect(describeInvoiceLock(status('offen', 'nicht_eingereicht'))).toBeNull();
  });

  it.each([
    ['bezahlt', 'nicht_eingereicht', 'bezahlt', 'payment', 'Zahlung zurücknehmen'],
    ['offen', 'eingereicht', 'eingereicht', 'submission', 'Einreichung löschen'],
    ['bezahlt', 'eingereicht', 'bezahlt und eingereicht', 'submission', 'Einreichung löschen'],
    ['bezahlt', 'erstattet', 'bezahlt und abgerechnet', 'submission', 'Abrechnung löschen'],
  ] as const)('%s, %s: %s', (payment, submission, reason, takeBack, label) => {
    const current = status(payment, submission);
    expect(describeInvoiceLock(current)).toEqual({ reason, takeBack });
    expect(takeBackLabel(takeBack, current)).toBe(label);
  });
});

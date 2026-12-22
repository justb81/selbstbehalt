// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// How the invoice page explains the edit lock (docs/architecture.md §6.2): what locks the
// invoice, and which step has to be taken back first to edit everything again.

import { isInvoiceLocked, type InvoiceStatus } from '@selbstbehalt/shared';

export type TakeBackStep = 'payment' | 'submission';

export interface InvoiceLock {
  /** Completes „weil die Rechnung … ist". */
  reason: string;
  /** Submission before payment: it is the later step for most invoices. */
  takeBack: TakeBackStep;
}

type LockStatus = Pick<InvoiceStatus, 'payment' | 'submission'>;

/** What keeps the invoice locked; `null` while everything is editable. */
export function describeInvoiceLock(status: LockStatus): InvoiceLock | null {
  if (!isInvoiceLocked(status)) return null;
  const reasons = [
    status.payment === 'bezahlt' && 'bezahlt',
    status.submission === 'eingereicht' && 'eingereicht',
    status.submission === 'erstattet' && 'abgerechnet',
  ].filter((reason) => reason !== false);
  return {
    reason: reasons.join(' und '),
    takeBack: status.submission === 'nicht_eingereicht' ? 'payment' : 'submission',
  };
}

/** The action that takes the step back; deleting a submission or statement loses its data. */
export function takeBackLabel(step: TakeBackStep, { submission }: LockStatus): string {
  if (step === 'payment') return 'Zahlung zurücknehmen';
  return submission === 'erstattet' ? 'Abrechnung löschen' : 'Einreichung löschen';
}

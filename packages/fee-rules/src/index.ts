// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// @selbstbehalt/fee-rules — the fee-schedule tables (GOÄ, GOZ, GOT), the invoice
// text parser and the full rule validation. No DOM, no UI, no network.

export * from './goae-parser.js';
export * from './charged-amount.js';
export * from './data/fee-schedule.js';
export {
  FEE_SCHEDULE_IDS,
  SUPPORTED_INVOICE_SCHEDULES,
  categoryToSchedule,
  loadFeeIndex,
  loadFeeTable,
  lookupFeeEntry,
} from './data/fee-tables.js';

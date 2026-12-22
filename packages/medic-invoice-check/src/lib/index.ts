// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// @selbstbehalt/medic-invoice-check — the framework-light, backend-free
// scan-and-check engine for German medical invoices, shared by apps/frontend and
// the GOÄ-Wächter demo (see issue #166): the on-device OCR pipeline and the
// reusable scan + review UI around the parser of @selbstbehalt/fee-rules.
// Nothing here talks to a backend or sends an image off-device. Only what another
// package imports is exported.

export { default as InvoiceReview } from './components/InvoiceReview.svelte';
export type { ReviewPositionRow } from './components/invoice-review-types.js';
export type { ScanResult } from './ocr/scan-flow.js';
export { configureOcr } from './ocr/scan-ocr.js';
export { resolveOcrAssets } from './ocr/types.js';

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * Lazily loads the static, version-controlled fee-schedule tables (GOÄ/GOZ/GOT)
 * for the invoice parser (#16) and the scan flow (#26).
 *
 * Each table is a sizable JSON file (GOÄ ~1 MB, GOT ~354 KB, GOZ ~117 KB), so
 * they are pulled in via per-schedule dynamic `import()` — each becomes its own
 * code-split chunk that is fetched (and `JSON.parse`d) only when the user
 * actually scans against that schedule, then cached. This module itself stays
 * JSON-free, so importing {@link FEE_SCHEDULE_IDS} never drags a table in.
 * Tables are generated reproducibly from the source XML under `data/input/`
 * (see docs/data-format.md, `pnpm fees:build`); never edited here.
 */
import type { GoaeCategory } from '@selbstbehalt/shared';

import { buildIndex, normalizeZiffer } from '../goae-parser.js';
import type { FeeEntry, FeeScheduleId, FeeScheduleTable } from './fee-schedule.js';

/** Every schedule this package's data covers (part of the public API). */
export const FEE_SCHEDULE_IDS: readonly FeeScheduleId[] = ['GOÄ', 'GOZ', 'GOT'];

/**
 * Schedules the human medical/dental scan-and-check UI (`OCRScanner`,
 * `InvoiceReview`) offers and auto-detects against. GOT (veterinary) is
 * deliberately excluded here — issues #183/#224 — pending a separate
 * vet-invoice app; its table and parser rules stay fully supported above.
 */
export const SUPPORTED_INVOICE_SCHEDULES: readonly FeeScheduleId[] = ['GOÄ', 'GOZ'];

/** Per-schedule dynamic importers — each resolves to its own bundle chunk. */
const loaders: Record<FeeScheduleId, () => Promise<{ default: unknown }>> = {
  GOÄ: () => import('./goae.json', { with: { type: 'json' } }),
  GOZ: () => import('./goz.json', { with: { type: 'json' } }),
  GOT: () => import('./got.json', { with: { type: 'json' } }),
};

const cache = new Map<FeeScheduleId, FeeScheduleTable>();

/** Loads (and caches) the bundled table for a schedule id. */
export async function loadFeeTable(schedule: FeeScheduleId): Promise<FeeScheduleTable> {
  const cached = cache.get(schedule);
  if (cached) return cached;
  const module = await loaders[schedule]();
  const table = module.default as unknown as FeeScheduleTable;
  cache.set(schedule, table);
  return table;
}

const indexCache = new Map<FeeScheduleId, Map<string, FeeEntry>>();

/** Loads a schedule's table and returns its (cached) Ziffer → entry index. */
export async function loadFeeIndex(schedule: FeeScheduleId): Promise<Map<string, FeeEntry>> {
  const cached = indexCache.get(schedule);
  if (cached) return cached;
  const index = buildIndex(await loadFeeTable(schedule));
  indexCache.set(schedule, index);
  return index;
}

/**
 * The fee schedule a position category is looked up in: GOZ and GOT name their
 * own table, everything else falls back to GOÄ.
 */
export function categoryToSchedule(category: GoaeCategory | null | undefined): FeeScheduleId {
  return category === 'GOZ' || category === 'GOT' ? category : 'GOÄ';
}

/** The table entry for a position's category and Ziffer, if there is one. */
export async function lookupFeeEntry(
  category: GoaeCategory | null,
  ziffer: string,
): Promise<FeeEntry | undefined> {
  const index = await loadFeeIndex(categoryToSchedule(category));
  return index.get(normalizeZiffer(ziffer));
}

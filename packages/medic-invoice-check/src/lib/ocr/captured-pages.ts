// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
/**
 * The pages of one invoice between capture and recognition (docs/architecture.md §6.1).
 *
 * Every page carries its own verdict and its own origin, so that a single bad page
 * can be taken again while the others stay.
 */
import { createPagePreview, PREVIEW_MAX_PAGES, type ImagePagePreview } from './preview';
import type { QualityIssue, QualityReport } from './quality';
import { isScanImagePage, type ScanPage } from './types';

/** Where a page came from; a replacement is asked for the same way. */
export type PageSource = 'camera' | 'file';

export interface CapturedPage {
  id: number;
  page: ScanPage;
  /**
   * Snapshot for the screen, taken on capture: recognition detaches the frame's buffer.
   * `null` for a page without pixels (PDF text layer) and past {@link PREVIEW_MAX_PAGES}.
   */
  preview: ImagePagePreview | null;
  /** What makes the page hard to read, root cause first; empty when nothing does. */
  issues: QualityIssue[];
  source: PageSource;
  /** The user has seen {@link issues} and wants the page read anyway. */
  accepted: boolean;
}

/** Where newly captured pages go: a new invoice, its end, or in place of one page (by id). */
export type CaptureTarget = 'new' | 'append' | number;

/** Whether the user still has to decide about a page. */
export function isDoubtful(page: CapturedPage): boolean {
  return page.issues.length > 0 && !page.accepted;
}

let nextId = 1;

/**
 * Puts freshly loaded pages where {@link CaptureTarget} says and judges each one that has
 * pixels. Returns a new list; `pages` stays untouched.
 */
export function placePages(
  pages: readonly CapturedPage[],
  loaded: readonly ScanPage[],
  options: {
    target: CaptureTarget;
    source: PageSource;
    assess: (image: ImageData) => QualityReport;
  },
): CapturedPage[] {
  const { target, source, assess } = options;
  const replaced = typeof target === 'number' ? pages.findIndex((p) => p.id === target) : -1;
  const kept = target === 'new' ? [] : pages.filter((_, i) => i !== replaced);
  let previews = kept.filter((p) => p.preview).length;

  const added = loaded.map((page, i): CapturedPage => {
    const base = { id: nextId++, page, source, accepted: false };
    if (!isScanImagePage(page)) return { ...base, preview: null, issues: [] };
    const keepsPreview = previews < PREVIEW_MAX_PAGES;
    if (keepsPreview) previews += 1;
    return {
      ...base,
      preview: keepsPreview ? createPagePreview(page.image, { documentPage: i + 1 }) : null,
      issues: assess(page.image).issues,
    };
  });
  return kept.toSpliced(replaced < 0 ? kept.length : replaced, 0, ...added);
}

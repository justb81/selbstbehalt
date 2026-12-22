// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { flat, imageData } from '../test-utils/images';
import { isDoubtful, placePages, type CapturedPage, type CaptureTarget } from './captured-pages';
import { PREVIEW_MAX_PAGES } from './preview';
import { assessImageQuality, type QualityReport } from './quality';
import type { ScanPage } from './types';

const OK: QualityReport = { ...assessImageQuality(flat(8, 8)), ok: true, issues: [] };
const BAD = assessImageQuality(flat(8, 8));

/** Pages are told apart by their width. */
const photo = (width: number): ScanPage => ({ kind: 'image', image: imageData(width, 1) });
const text: ScanPage = { kind: 'text', lines: [] };

const place = (
  pages: CapturedPage[],
  loaded: ScanPage[],
  target: CaptureTarget,
  assess = () => OK,
) => placePages(pages, loaded, { target, source: 'camera', assess });

const widths = (pages: CapturedPage[]) =>
  pages.map(({ page }) => (page.kind === 'image' ? page.image.width : 'text'));

describe('placePages', () => {
  it('starts anew, appends, and replaces a page in its place', () => {
    const first = place([], [photo(1), photo(2)], 'new');
    const more = place(first, [photo(3)], 'append');
    expect(widths(more)).toEqual([1, 2, 3]);

    expect(widths(place(more, [photo(4)], more[1]!.id))).toEqual([1, 4, 3]);
    // One file may hold several pages.
    expect(widths(place(more, [photo(4), photo(5)], more[0]!.id))).toEqual([4, 5, 2, 3]);
    expect(widths(place(more, [photo(6)], 'new'))).toEqual([6]);
  });

  it('appends when the page to replace is gone', () => {
    const pages = place([], [photo(1)], 'new');
    expect(widths(place(pages, [photo(2)], -1))).toEqual([1, 2]);
  });

  it('judges the pages that have pixels, and only those', () => {
    const pages = place([], [text, photo(1)], 'new', () => BAD);
    expect(pages.map(isDoubtful)).toEqual([false, true]);
    expect(pages.map((page) => page.preview === null)).toEqual([true, false]);
    expect(isDoubtful({ ...pages[1]!, accepted: true })).toBe(false);
  });

  it('keeps a bounded number of previews, counting the pages already there', () => {
    const many = Array.from({ length: PREVIEW_MAX_PAGES - 1 }, () => photo(1));
    const pages = place(place([], many, 'new'), [photo(1), photo(1)], 'append');
    expect(pages.map((page) => page.preview !== null)).toEqual([
      ...many.map(() => true),
      true,
      false,
    ]);
  });
});

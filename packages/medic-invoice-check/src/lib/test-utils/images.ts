// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Image and OCR fixtures of this package's tests. `ImageData` is built
// structurally because jsdom ships none (it is a canvas API).

import type { OcrResult } from '../ocr/types';

/** An ImageData-like value; without `data` every byte is 0. */
export function imageData(
  width: number,
  height: number,
  data: ArrayLike<number> = new Uint8ClampedArray(width * height * 4),
): ImageData {
  return {
    data: new Uint8ClampedArray(data),
    width,
    height,
    colorSpace: 'srgb',
  } as unknown as ImageData;
}

/**
 * An opaque grayscale image from per-pixel luma values. Rec. 601's weights sum
 * to exactly 1, so a neutral pixel's luma is the value itself.
 */
export function gray(width: number, height: number, lumas: number[]): ImageData {
  return imageData(
    width,
    height,
    lumas.flatMap((value) => [value, value, value, 255]),
  );
}

/** A single-tone opaque image: no edges and no contrast. */
export function flat(width: number, height: number, value = 128): ImageData {
  return gray(width, height, Array<number>(width * height).fill(value));
}

/** A 4×4 checkerboard — the sharpest pattern that fits an interior. */
export function checkerboard(dark: number, light: number): ImageData {
  return gray(
    4,
    4,
    Array.from({ length: 16 }, (_, i) => (((i % 4) + Math.floor(i / 4)) % 2 === 0 ? dark : light)),
  );
}

/** A recognised line; without `points` it carries no geometry, like a PDF text layer. */
export function ocrLine(
  text: string,
  points: Array<[number, number]> = [],
  confidence = 0.9,
): OcrResult {
  return { text, bbox: { points }, confidence };
}

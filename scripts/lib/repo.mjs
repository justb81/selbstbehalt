// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Repository facts and small helpers shared by the scripts in scripts/.
//
// Node built-ins only: .github/workflows/headers.yml runs
// check-spdx-headers.mjs and check-doc-refs.mjs without `pnpm install`.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every app that serves the on-device OCR assets from its own static/models/. */
export const OCR_APPS = ['apps/frontend', 'apps/goae-waechter'];

/** Runs the system `curl`; only its stderr is shown. Throws on a non-zero exit. */
export function curl(args) {
  execFileSync('curl', args, { stdio: ['ignore', 'ignore', 'inherit'] });
}

export function round2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

/**
 * Paths of all git-tracked files below the current directory, without symlinks
 * (mode 120000): those have no content of their own to check.
 */
export function trackedFiles() {
  return execFileSync('git', ['ls-files', '-s', '-z'], { encoding: 'utf8', maxBuffer: 32 << 20 })
    .split('\0')
    .filter((entry) => entry && !entry.startsWith('120000 '))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1));
}

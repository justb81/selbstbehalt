// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The positions roll-up per versicherte Person (architecture §8.5.1, #239) that
// the Selbstbehalt radar on the dashboard and on /stats is computed from.

import type { InsuredPerson, PositionYearRollup } from '@selbstbehalt/shared';

import { partialFailureMessage, settledValues } from '#lib/utils/partial-load.js';

import { api } from './index.js';

export interface PersonRollups {
  /** Per insured person id; `null` means "did not load", not "nothing claimed". */
  rollups: Map<string, PositionYearRollup | null>;
  /** Notice naming how many roll-ups are missing, or `null` when all loaded. */
  warning: string | null;
}

/**
 * Settled, not `all`: one person's failure must not lose the others — and must
 * not be swallowed either, or a missing roll-up renders as a green "Einreichen
 * folgenlos" Ampel (issue #381).
 */
export async function loadPersonRollups(
  insuredPersons: ReadonlyArray<Pick<InsuredPerson, 'id'>>,
): Promise<PersonRollups> {
  const values = settledValues(
    await Promise.allSettled(insuredPersons.map((ip) => api.stats.positions(ip.id))),
  );
  return {
    rollups: new Map(insuredPersons.map((ip, i) => [ip.id, values[i] ?? null])),
    warning: partialFailureMessage(
      values.filter((v) => v === null).length,
      values.length,
      'Selbstbehalt-Werte',
    ),
  };
}

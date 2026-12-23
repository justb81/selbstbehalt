// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fixedLadder } from '@selbstbehalt/shared/testing';

import { computeSelbstbehaltRadar } from '#lib/utils/selbstbehalt-radar.js';
import { yearStatus } from '#lib/utils/year-status.js';
import YearCard from './YearCard.svelte';

/** A Selbstbehalt of 600 € and a refund of 400 € that a claim would cost. */
function setup({ R_Y = 300, refund = 400, missing = null as string | null } = {}) {
  const radar = computeSelbstbehaltRadar({
    year: 2026,
    components: [{ selfRetention: 600, breRelevant: true, R_Y, alreadyReimbursed: 0 }],
    breStructure: refund > 0 ? fixedLadder('2025-01-01', refund) : null,
    premiumOf: () => 1,
    discountRate: 0,
    claimFreeProbability: 0,
    asOf: '2026-06-15',
  });
  render(YearCard, {
    props: {
      insurer: 'Muster-PKV',
      radar,
      status: yearStatus(radar, { awaitingSettlement: false, isOver: false }),
      missing,
      standing: { label: 'Rückerstattung jetzt', detail: 'Stufe 1 von 1', amount: 400 },
      discountRate: 0.03,
    },
  });
}

/** The lines of the calculation; `formatEur` separates the unit with a no-break space. */
const calculation = () =>
  screen
    .getAllByRole('term')
    .map((term) =>
      `${term.textContent}: ${term.nextElementSibling?.textContent}`.replaceAll('\u00a0', ' '),
    );

describe('YearCard', () => {
  it('answers, and shows how the answer comes about on request', async () => {
    setup();
    expect(
      screen.getByRole('heading', { name: 'Einreichen lohnt sich noch nicht' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Der Strich markiert den Selbstbehalt von 600,00/)).toBeVisible();
    expect(screen.queryByRole('term')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Rechenweg' }));
    expect(calculation()).toEqual([
      'Selbstbehalt: 600,00 €',
      'Rückerstattung, die du verlierst: 400,00 €',
      'Einreichen lohnt ab: 1.000,00 €',
      'Gesammelt 2026: 300,00 €',
      'Es fehlen: 700,00 €',
    ]);
    expect(screen.getByText(/auf\s+heute umgerechnet, mit 3,0\s% Zinsen/)).toBeVisible();
  });

  it('explains no interest where no refund is at stake', async () => {
    setup({ R_Y: 700, refund: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'Rechenweg' }));
    expect(calculation().at(-1)).toBe('Vorteil beim Einreichen: 100,00 €');
    expect(screen.queryByText(/Zinsen/)).not.toBeInTheDocument();
  });

  it('says that the sum is not complete while something is missing', () => {
    setup({ missing: 'Leistungen fehlen noch' });
    expect(
      screen.getByText(
        'Leistungen fehlen noch. Bis dahin zählen hier nur abgerechnete Rechnungen.',
      ),
    ).toBeVisible();
  });
});

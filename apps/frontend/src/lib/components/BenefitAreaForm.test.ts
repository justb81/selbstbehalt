// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { IncludedBenefit } from '@selbstbehalt/shared';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import BenefitAreaForm from './BenefitAreaForm.svelte';

const TIERED: IncludedBenefit = {
  category: 'zahnersatz',
  tiers: [
    { up_to: 5000, pct: 80 },
    { up_to: null, pct: 50 },
  ],
};

function setup(benefit?: IncludedBenefit, props: object = {}) {
  const onSave = vi.fn();
  render(BenefitAreaForm, {
    props: {
      category: 'zahnersatz',
      benefit,
      start: '2026-01-01',
      birthDate: null,
      asOf: new Date(2026, 5, 15),
      hasDeductible: true,
      withBeihilfe: false,
      saving: false,
      error: null,
      cancelHref: '/back',
      onSave,
      ...props,
    },
  });
  return onSave;
}
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const toggle = (name: RegExp) => userEvent.click(screen.getByRole('switch', { name }));
const field = (name: string | RegExp) => screen.getByRole('spinbutton', { name });
async function enter(name: string | RegExp, value: string) {
  await userEvent.clear(field(name));
  await userEvent.type(field(name), value);
}

describe('BenefitAreaForm', () => {
  it('saves a new area that pays everything with one click', async () => {
    const onSave = setup();
    await press('Speichern');
    expect(onSave).toHaveBeenCalledWith({
      category: 'zahnersatz',
      tiers: [{ up_to: null, pct: 100 }],
    });
  });

  it('adds and removes tiers, years and limits', async () => {
    const onSave = setup(TIERED);
    await press('+ Weitere Stufe');
    expect(field('2. Stufe bis (€)')).toHaveFocus();
    await userEvent.type(field('2. Stufe bis (€)'), '8000');
    await press('+ Weitere Stufe');
    await press('Letzte Stufe entfernen');

    await toggle(/^Erste Jahre begrenzt/);
    await userEvent.type(field('Im 1. Jahr in Euro'), '1000');
    await press('+ Weiteres Jahr');
    await userEvent.type(field('Bis zum 2. Jahr zusammen in Euro'), '2000');
    await press('+ Weiteres Jahr');
    await press('Letztes Jahr entfernen');
    await press('Bleibt es dabei');

    await toggle(/^Höchstbetrag/);
    await userEvent.type(field('Höchstens in Euro'), '600');
    await press('je Behandlung');
    await press('+ Weiterer Höchstbetrag');
    await press('Letzten entfernen');

    await press('Speichern');
    expect(onSave).toHaveBeenCalledWith({
      category: 'zahnersatz',
      tiers: [
        { up_to: 5000, pct: 80 },
        { up_to: 8000, pct: 50 },
        { up_to: null, pct: 50 },
      ],
      annual_staffel: [
        { policy_year: 1, cumulative_cap: 1000 },
        { policy_year: 2, cumulative_cap: 2000 },
      ],
      limits: [{ scope: 'behandlung', max_amount: 600 }],
    });
  });

  it('leads to the first field to correct and clears it while typing', async () => {
    const onSave = setup();
    await toggle(/^Wartezeit/);
    expect(screen.queryByText(/ganzen Monaten/)).not.toBeInTheDocument();
    await press('Speichern');
    expect(onSave).not.toHaveBeenCalled();
    const months = field('Monate');
    expect(months).toHaveFocus();
    expect(months).toBeInvalid();
    expect(months).toHaveAccessibleDescription(/ganzen Monaten/);

    await userEvent.type(months, '8');
    expect(months).toBeValid();
    await press('Speichern');
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ waiting_period_months: 8 }));
  });

  it('calculates a sample that follows the entries', async () => {
    setup(TIERED);
    expect(field('Bei einer Rechnung über in Euro')).toHaveValue(7500);
    expect(screen.getByText(/^5\.250,00/)).toBeVisible();
    expect(screen.getByText('erstattet der Tarif, vor Abzug des Selbstbehalts')).toBeVisible();

    await enter('darüber in Prozent', '0');
    expect(screen.getByText(/^4\.000,00/)).toBeVisible();
    await enter('Bei einer Rechnung über in Euro', '1000');
    expect(screen.getByText(/^800,00/)).toBeVisible();
    await userEvent.clear(field('darüber in Prozent'));
    expect(screen.getByText(/sobald alle Felder ausgefüllt sind/)).toBeVisible();
  });

  it('says that the sample needs the start of the cover', async () => {
    setup({ ...TIERED, waiting_period_months: 8 }, { start: null, hasDeductible: false });
    expect(screen.getByText('Dafür fehlt noch der Beginn der Versicherung.')).toBeVisible();
    await toggle(/^Wartezeit/);
    expect(screen.getByText('erstattet der Tarif')).toBeVisible();
  });

  it('asks for the Beihilfe only where there is one', async () => {
    const onSave = setup(undefined, { withBeihilfe: true });
    await toggle(/^Beihilfe/);
    await userEvent.type(field('Anteil der Beihilfe in Prozent'), '70');
    await press('Speichern');
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ beihilfe_satz: 70 }));
  });

  it('shows why saving failed', () => {
    setup(undefined, { error: 'Server sagt nein.', saving: true });
    expect(screen.getByText('Server sagt nein.')).toBeVisible();
    expect(screen.queryByRole('switch', { name: /^Beihilfe/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });
});

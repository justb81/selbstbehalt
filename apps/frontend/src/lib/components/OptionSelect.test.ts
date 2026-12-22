// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import OptionSelect from './OptionSelect.svelte';

const items = [
  { value: 'pct', label: '% × Monate' },
  { value: 'eur', label: 'Fixer €-Betrag' },
];

const props = (overrides: Record<string, unknown> = {}) => ({
  items,
  value: 'eur',
  onValueChange: vi.fn(),
  'aria-label': 'Art',
  ...overrides,
});

describe('OptionSelect', () => {
  it('shows the label of the selected value, not the raw value', () => {
    render(OptionSelect, { props: props() });
    expect(screen.getByRole('combobox', { name: 'Art' })).toHaveTextContent('Fixer €-Betrag');
  });

  it('shows the placeholder while nothing is selected', () => {
    render(OptionSelect, { props: props({ value: '', placeholder: 'Bitte wählen …' }) });
    expect(screen.getByRole('combobox', { name: 'Art' })).toHaveTextContent('Bitte wählen …');
  });

  it('forwards id, class and disabled to the trigger', () => {
    render(OptionSelect, {
      props: props({ id: 'unit', triggerClass: 'w-28', disabled: true }),
    });
    const trigger = screen.getByRole('combobox', { name: 'Art' });
    expect(trigger).toHaveAttribute('id', 'unit');
    expect(trigger).toHaveClass('w-28');
    expect(trigger).toBeDisabled();
  });
});

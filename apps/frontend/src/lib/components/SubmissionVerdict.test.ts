// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from '@testing-library/svelte';
import type { InsuredPerson } from '@selbstbehalt/shared';
import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/paths', () => ({
  resolve: (pattern: string, { id }: { id: string }) => pattern.replace('[id]', id),
}));

import SubmissionVerdict from './SubmissionVerdict.svelte';

const row = (label: string) => screen.getByText(label).parentElement;

describe('SubmissionVerdict', () => {
  it('shows the sum behind the advice', () => {
    render(SubmissionVerdict, {
      props: {
        verdict: {
          title: 'Einreichen lohnt sich',
          text: '',
          keep: false,
          calculation: { payout: 2290.76, lostRefund: 1923.53, benefit: 367.23 },
        },
        insuredPerson: { person_id: 'person-1' } as InsuredPerson,
      },
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Einreichen lohnt sich' })).toBeVisible();
    expect(row('Entgehende Rückerstattung')).toHaveTextContent(/-1\.923,53\s€/);
    expect(row('Vorteil')).toHaveTextContent(/367,23\s€/);
    expect(screen.getByRole('link', { name: 'Ganzes Jahr ansehen' })).toHaveAttribute(
      'href',
      '/family/persons/person-1',
    );
  });

  it('calls a loss a loss', () => {
    render(SubmissionVerdict, {
      props: {
        verdict: {
          title: 'Lieber behalten',
          text: 'Warum',
          keep: true,
          calculation: { payout: 50, lostRefund: 400, benefit: -350 },
        },
        insuredPerson: null,
      },
    });
    expect(row('Nachteil')).toHaveTextContent(/Nachteil\s*350,00\s€/);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

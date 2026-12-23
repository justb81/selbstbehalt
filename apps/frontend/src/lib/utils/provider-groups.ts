// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The invoice list „Nach Praxis" (docs/architecture.md §5.2): one entry per practice with
// what its invoices add up to.

import {
  roundCents,
  type InvoiceWithPositions,
  type Provider,
  type ProviderType,
} from '@selbstbehalt/shared';

export interface ProviderGroup {
  provider: Pick<Provider, 'id' | 'name'> & { provider_type: ProviderType | null };
  /** Number of matching invoices, 0 for a practice that has none at all. */
  count: number;
  /** Sum of the invoice amounts in EUR. */
  total: number;
  /** Date of the latest matching invoice. */
  latest: string | null;
}

/**
 * Sums the matching invoices per practice, the one billed last first. With `includeUnused`
 * the practices without any invoice follow by name; nothing else would lead to them.
 */
export function groupByProvider(
  providers: readonly Provider[],
  invoices: readonly InvoiceWithPositions[],
  {
    matches,
    includeUnused,
  }: { matches: (i: InvoiceWithPositions) => boolean; includeUnused: boolean },
): ProviderGroup[] {
  const byProvider = Map.groupBy(invoices.filter(matches), (invoice) => invoice.provider_id);
  const groups = providers.flatMap((provider): ProviderGroup[] => {
    const own = byProvider.get(provider.id) ?? [];
    if (own.length === 0 && !(includeUnused && provider.invoice_count === 0)) return [];
    return [
      {
        provider: {
          id: provider.id,
          name: provider.name,
          provider_type: provider.provider_type ?? null,
        },
        count: own.length,
        total: roundCents(own.reduce((sum, invoice) => sum + invoice.total_amount, 0)),
        latest:
          own
            .map((invoice) => invoice.invoice_date)
            .sort()
            .at(-1) ?? null,
      },
    ];
  });
  return groups.sort(
    (a, b) =>
      (b.latest ?? '').localeCompare(a.latest ?? '') ||
      a.provider.name.localeCompare(b.provider.name, 'de'),
  );
}

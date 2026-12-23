<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The invoices „Nach Praxis" (docs/architecture.md §5.2): one link per practice with the
  sum of the invoices the filter lets through. The rules live in
  `#lib/utils/provider-groups.ts`.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import {
    formatDate,
    formatEur,
    PROVIDER_TYPE_LABELS,
    type InsuredPerson,
    type InvoiceWithPositions,
    type Provider,
  } from '@selbstbehalt/shared';
  import { Card } from '@selbstbehalt/ui/card';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import { invoiceMatcher, isFiltered, type InvoiceFilter } from '#lib/utils/invoice-groups.js';
  import { groupByProvider, type ProviderGroup } from '#lib/utils/provider-groups.js';

  let {
    providers,
    invoices,
    insuredPersons,
    filter,
  }: {
    providers: Provider[];
    invoices: InvoiceWithPositions[];
    insuredPersons: InsuredPerson[];
    filter: InvoiceFilter;
  } = $props();

  const filtered = $derived(isFiltered(filter));
  const groups = $derived(
    groupByProvider(providers, invoices, {
      matches: invoiceMatcher(filter, insuredPersons),
      includeUnused: !filtered,
    }),
  );

  const describe = ({ provider, count, latest }: ProviderGroup) =>
    [
      provider.provider_type && PROVIDER_TYPE_LABELS[provider.provider_type],
      count === 1 && latest ? formatDate(latest) : `${count || 'keine'} Rechnungen`,
    ]
      .filter(Boolean)
      .join(' · ');
</script>

<p class="sr-only" role="status">{groups.length} {groups.length === 1 ? 'Praxis' : 'Praxen'}</p>
{#if groups.length === 0}
  <EmptyState
    compact
    message={filtered ? 'Keine Praxis entspricht dem Filter.' : 'Noch keine Praxen vorhanden.'}
  />
{:else}
  <Card class="gap-0 py-0">
    <ul>
      {#each groups as group (group.provider.id)}
        <li class="border-b border-border last:border-b-0">
          <a
            href={resolve('/providers/[id]', { id: group.provider.id })}
            class="flex items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
          >
            <span class="min-w-0 flex-1 space-y-0.5">
              <span class="line-clamp-2 text-base font-semibold break-words">
                {group.provider.name}
              </span>
              <span class="block text-sm text-muted-foreground">{describe(group)}</span>
            </span>
            {#if group.count > 0}
              <span class="shrink-0 text-base font-semibold tabular-nums">
                {formatEur(group.total)}
              </span>
            {/if}
            <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </a>
        </li>
      {/each}
    </ul>
  </Card>
{/if}

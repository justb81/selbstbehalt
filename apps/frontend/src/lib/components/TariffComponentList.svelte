<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The Tarifbausteine of one insured person with what they cost today, each leading to its
  page (docs/architecture.md §5.2). Further rows about the same cover go into `children`.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import {
    TARIFF_COMPONENT_LABELS,
    formatEur,
    paysInvoices,
    premiumEntryAt,
    type InsuredPerson,
    type TariffComponent,
  } from '@selbstbehalt/shared';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';

  let { person, asOf, children }: { person: InsuredPerson; asOf: Date; children?: Snippet } =
    $props();

  const describe = ({ tariff_name, self_retention }: TariffComponent) =>
    [tariff_name, self_retention > 0 && `Selbstbehalt ${formatEur(self_retention)}`]
      .filter(Boolean)
      .join(' · ');
</script>

<Card class="gap-0 overflow-hidden py-0">
  <ul>
    {#each person.components as component (component.id)}
      <li class={cn('border-b border-border', !children && 'last:border-b-0')}>
        <a
          href={resolve('/family/persons/[id]/components/[componentId]', {
            id: person.person_id,
            componentId: component.id,
          })}
          class="flex min-h-14 items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        >
          <span class="min-w-0 flex-1 space-y-0.5">
            <span class="block text-base font-semibold">
              {TARIFF_COMPONENT_LABELS[component.kind]}
            </span>
            <span class="block text-sm break-words text-muted-foreground empty:hidden">
              {describe(component)}
            </span>
            {#if paysInvoices(component.kind) && !component.included_benefits}
              <span class="block text-sm text-warning">Leistungen fehlen noch</span>
            {/if}
          </span>
          <span class="shrink-0 tabular-nums">
            {formatEur(premiumEntryAt(component.premiums, asOf).monthly_premium)}
          </span>
          <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </a>
      </li>
    {/each}
  </ul>
  {@render children?.()}
</Card>

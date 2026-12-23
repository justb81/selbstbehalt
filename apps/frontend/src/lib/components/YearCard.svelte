<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One Leistungsjahr of a person on one contract (docs/architecture.md §5.2, §8.5): does
  submitting pay off, how far is it until then, what is at stake, and how that comes about.
-->
<script lang="ts">
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import { formatEur, formatPercent } from '@selbstbehalt/shared';
  import { Card } from '@selbstbehalt/ui/card';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '@selbstbehalt/ui/collapsible';
  import { cn } from '@selbstbehalt/ui/utils';
  import type { RefundStanding } from '#lib/utils/refund-ladder.js';
  import type { SBRadar } from '#lib/utils/selbstbehalt-radar.js';
  import { foldTriggerClass } from '#lib/utils/variant-classes.js';
  import { yearCalculation, type YearStatus } from '#lib/utils/year-status.js';
  import YearBar from './YearBar.svelte';

  let {
    insurer,
    radar,
    status,
    missing,
    standing,
    discountRate,
  }: {
    /** Named only where the person is insured more than once. */
    insurer: string | null;
    radar: SBRadar;
    status: YearStatus;
    /** What has to be entered before a reimbursement can be calculated. */
    missing: string | null;
    /** The premium refund as it stands today, `null` for a past year or without a ladder. */
    standing: RefundStanding | null;
    discountRate: number;
  } = $props();
</script>

<Card class="gap-0 py-0">
  <div class="space-y-2 px-4 py-4">
    {#if insurer}<p class="text-sm text-muted-foreground">{insurer}</p>{/if}
    <h3 class="text-lg font-bold">{status.title}</h3>
    <div>
      <YearBar {status} />
      <p
        class="flex flex-wrap justify-between gap-x-3 pt-1 text-sm text-muted-foreground tabular-nums"
      >
        <span>{status.collected}</span>
        <span>{status.threshold}</span>
      </p>
    </div>
    {#if status.bar?.selbstbehalt != null}
      <p class="text-sm text-muted-foreground">
        Der Strich markiert den Selbstbehalt von {formatEur(radar.selbstbehalt)}.
      </p>
    {/if}
    {#if missing}
      <p class="text-sm text-warning">
        {missing}. Bis dahin zählen hier nur abgerechnete Rechnungen.
      </p>
    {/if}
  </div>
  {#if standing}
    <div class="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
      <div class="min-w-0">
        <p class="font-semibold">{standing.label}</p>
        <p class="text-sm text-muted-foreground">{standing.detail}</p>
      </div>
      {#if standing.amount !== null}
        <p class="shrink-0 text-lg font-bold tabular-nums">{formatEur(standing.amount)}</p>
      {/if}
    </div>
  {/if}
  <Collapsible class="border-t border-border">
    <CollapsibleTrigger class={foldTriggerClass}>
      Rechenweg
      <ChevronDownIcon
        class="size-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
        aria-hidden="true"
      />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div class="space-y-3 px-4 pb-4">
        <dl>
          {#each yearCalculation(radar) as { label, amount, total } (label)}
            <div
              class={cn(
                'flex items-baseline justify-between gap-3 py-1.5',
                total && 'border-t border-border font-semibold',
              )}
            >
              <dt class={cn(!total && 'text-muted-foreground')}>{label}</dt>
              <dd class="tabular-nums">{formatEur(amount)}</dd>
            </div>
          {/each}
        </dl>
        {#if radar.npvThreshold > 0}
          <p class="text-sm text-muted-foreground">
            Verloren gehen nach einer Auszahlung auch höhere Stufen der nächsten Jahre. Sie sind auf
            heute umgerechnet, mit {formatPercent(discountRate)} Zinsen im Jahr.
          </p>
        {/if}
      </div>
    </CollapsibleContent>
  </Collapsible>
</Card>

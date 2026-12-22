<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The positions of one invoice (docs/architecture.md §5.2): a list instead of a table, so
  nothing scrolls sideways on a phone. Folded there, because the steps matter more; open
  where there is room and while the invoice still has to be checked.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import {
    formatDate,
    formatDecimal,
    formatEur,
    splitFlagReasons,
    type InvoicePosition,
  } from '@selbstbehalt/shared';
  import { Card } from '@selbstbehalt/ui/card';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '@selbstbehalt/ui/collapsible';
  import { refundStatus } from '#lib/utils/position-refund.js';
  import { foldTriggerClass } from '#lib/utils/variant-classes.js';

  let { positions, initiallyOpen }: { positions: InvoicePosition[]; initiallyOpen: boolean } =
    $props();

  let open = $state(
    untrack(() => initiallyOpen) || window.matchMedia('(min-width: 640px)').matches,
  );

  /** `15.03.2026 · 4,66 € × 2,3`; the calculation only where there is one. */
  function meta(position: InvoicePosition): string {
    const quantity = position.quantity ?? 1;
    const factors = [
      position.multiplier !== 1 && formatDecimal(position.multiplier),
      quantity !== 1 && String(quantity),
    ].filter(Boolean);
    return [
      formatDate(position.treatment_date),
      factors.length > 0 && [formatEur(position.base_amount), ...factors].join(' × '),
    ]
      .filter(Boolean)
      .join(' · ');
  }
</script>

<Card class="gap-0 py-0">
  <Collapsible bind:open>
    <CollapsibleTrigger class={foldTriggerClass}>
      {positions.length}
      {positions.length === 1 ? 'Position' : 'Positionen'}
      <ChevronDownIcon class="size-5 transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <ul class="border-t border-border">
        {#each positions as position (position.id)}
          {@const refund = refundStatus(position.charged_amount, position.refund_amount)}
          <li class="flex gap-3 border-b border-border px-4 py-3 last:border-b-0">
            <div class="min-w-0 flex-1 space-y-0.5">
              <p class="break-words">
                <span class="font-semibold">{position.goae_number}</span>
                {position.description ?? ''}
              </p>
              <p class="text-sm text-muted-foreground tabular-nums">{meta(position)}</p>
              {#if position.is_valid === false}
                {#each splitFlagReasons(position.flag_reason) as reason, i (i)}
                  <p class="text-sm text-warning">{reason}</p>
                {/each}
              {/if}
            </div>
            <div class="shrink-0 text-right tabular-nums">
              <p class="font-medium">{formatEur(position.charged_amount)}</p>
              {#if refund.tone === 'partial'}
                <p class="text-sm text-warning">anerkannt {formatEur(position.refund_amount)}</p>
              {:else if refund.tone === 'rejected'}
                <p class="text-sm text-destructive">abgelehnt</p>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </CollapsibleContent>
  </Collapsible>
</Card>

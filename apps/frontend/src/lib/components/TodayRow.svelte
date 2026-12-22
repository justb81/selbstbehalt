<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One line of the start page's lists (docs/architecture.md §5.2): which invoice, why it is
  listed, and exactly one action. The name links to the invoice, so looking at it never
  requires taking the action.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { formatEur, type Invoice } from '@selbstbehalt/shared';
  import { cn } from '@selbstbehalt/ui/utils';
  import type { TodayReason } from '#lib/utils/today-tasks.js';
  import { REASON_CLASS } from './today-reason.js';

  let {
    invoice,
    href,
    person = null,
    reasons,
    action,
  }: {
    invoice: Invoice;
    /** Pre-resolved link to the invoice. */
    href: string;
    /** Treated person; `null` where there is only one to choose from. */
    person?: string | null;
    reasons: TodayReason[];
    action: Snippet;
  } = $props();

  const titleClass = 'block truncate text-base font-semibold text-foreground hover:underline';
</script>

<li class="flex items-center gap-3 border-b border-border py-3 pr-3 pl-4 last:border-b-0">
  <div class="min-w-0 flex-1 space-y-0.5">
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href is pre-resolved by caller -->
    <a {href} class={titleClass}>{invoice.provider_name}</a>
    <p class="text-sm text-muted-foreground">
      <span class="tabular-nums">{formatEur(invoice.total_amount)}</span>
      {#if person}<span>· {person}</span>{/if}
      {#each reasons as reason (reason.text)}
        · <span class={cn('inline-block', REASON_CLASS[reason.tone])}>{reason.text}</span>
      {/each}
    </p>
  </div>
  {@render action()}
</li>

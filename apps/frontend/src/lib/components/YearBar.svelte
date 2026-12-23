<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  How far a year's invoices have come (docs/architecture.md §5.2): the bar ends where
  submitting pays off, the line in it marks the Selbstbehalt. Decorative, because the same
  figures stand next to it as text.
-->
<script lang="ts">
  import { cn } from '@selbstbehalt/ui/utils';
  import type { YearStatus } from '#lib/utils/year-status.js';

  let { status, class: className }: { status: YearStatus; class?: string } = $props();

  // Forced colours (Windows high contrast) would paint all of it like the background.
  const FILL: Record<YearStatus['tone'], string> = {
    collecting: 'bg-primary',
    worth: 'bg-success',
    waiting: 'bg-muted-foreground',
  };
  const percent = (share: number) => `${Math.min(100, share * 100)}%`;
</script>

{#if status.bar}
  <div class={cn('relative py-1', className)} aria-hidden="true">
    <div
      class="h-2 overflow-hidden rounded-full bg-muted-foreground/20 forced-colors:border forced-colors:border-[color:CanvasText]"
    >
      <div
        class={cn(
          'h-full rounded-full forced-colors:bg-[color:Highlight] forced-colors:forced-color-adjust-none',
          FILL[status.tone],
        )}
        style:width={percent(status.bar.collected)}
      ></div>
    </div>
    {#if status.bar.selbstbehalt !== null}
      <div
        class="absolute inset-y-0 w-0.5 bg-foreground forced-colors:bg-[color:CanvasText] forced-colors:forced-color-adjust-none"
        style:left={percent(status.bar.selbstbehalt)}
      ></div>
    {/if}
  </div>
{/if}

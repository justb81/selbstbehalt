<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Reusable "no data" panel; pairs with LoadingState/ErrorState for a single feedback pattern.
  `bordered` renders it as a muted hint box with the action inline after the text.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    message,
    action,
    compact = false,
    bordered = false,
  }: { message: string; action?: Snippet; compact?: boolean; bordered?: boolean } = $props();
</script>

{#if bordered}
  <div
    class="rounded-md border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground"
    role="status"
  >
    {message}
    {#if action}{@render action()}{/if}
  </div>
{:else}
  <div
    class={[
      'flex flex-col items-center justify-center text-center gap-2',
      compact ? 'py-6' : 'py-16 gap-4',
    ].join(' ')}
    role="status"
  >
    <p class="text-muted-foreground">{message}</p>
    {#if action}{@render action()}{/if}
  </div>
{/if}

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- One of a few choices below each other, for those that need a second line to explain them. -->
<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check';
  import { cn } from '@selbstbehalt/ui/utils';
  import Chip from './Chip.svelte';

  let {
    active,
    title,
    detail,
    onclick,
  }: {
    active: boolean;
    title: string;
    detail: string;
    onclick: () => void;
  } = $props();
</script>

<Chip {active} {onclick} class="min-h-16 w-full justify-start gap-3 rounded-xl py-3 text-left">
  <span
    class={cn(
      'grid size-5 shrink-0 place-content-center rounded-full border border-input',
      active && 'border-primary bg-primary text-primary-foreground',
    )}
    aria-hidden="true"
  >
    {#if active}<CheckIcon class="size-3.5" />{/if}
  </span>
  <span class="min-w-0">
    <span class="block text-base font-semibold break-words">{title}</span>
    <span class="block text-sm font-normal text-muted-foreground">{detail}</span>
  </span>
</Chip>

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  A number for the short rows of a form, with its unit inside the field. The unit is only
  shown: the label or `aria-label` has to name it.
-->
<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import { Input } from '@selbstbehalt/ui/input';
  import { cn } from '@selbstbehalt/ui/utils';

  let {
    value = $bindable(),
    unit,
    class: className,
    ...props
  }: Omit<ComponentProps<typeof Input>, 'value' | 'type' | 'files' | 'class'> & {
    value: number | null;
    unit?: '€' | '%';
    /** Goes to the box around the field, e.g. its width. */
    class?: string;
  } = $props();
</script>

<div class={cn('relative shrink-0', className)}>
  <Input
    type="number"
    inputmode="decimal"
    min="0"
    step="any"
    bind:value
    class={cn(
      'h-11 [appearance:textfield] text-right tabular-nums [&::-webkit-inner-spin-button]:appearance-none',
      unit && 'pr-8',
    )}
    {...props}
  />
  <span
    class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground"
    aria-hidden="true"
  >
    {unit}
  </span>
</div>

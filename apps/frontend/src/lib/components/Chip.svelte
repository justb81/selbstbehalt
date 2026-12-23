<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- One of a few choices that stand side by side, pressed when it is the chosen one. -->
<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import { Button } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';

  let {
    active,
    class: className,
    ...props
  }: Omit<ComponentProps<typeof Button>, 'href' | 'variant'> & { active: boolean } = $props();
</script>

<Button
  variant="outline"
  aria-pressed={active}
  class={cn(
    'h-auto min-h-11 max-w-full px-4 py-1.5 wrap-anywhere whitespace-normal',
    active && 'border-primary bg-primary/10 font-semibold',
    className,
  )}
  {...props}
/>

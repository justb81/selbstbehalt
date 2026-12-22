<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  OptionSelect — a single-value shadcn Select over a flat option list. bits-ui
  needs the options twice (`items` on the root so `SelectValue` can show the
  chosen label, one `SelectItem` per option in the content); this component
  derives both from the one `items` prop.

  Further attributes (`id`, `aria-label`, `aria-labelledby`, …) go to the trigger.
-->
<script lang="ts">
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
  } from '@selbstbehalt/ui/select';

  let {
    items,
    value,
    onValueChange,
    placeholder = undefined,
    disabled = false,
    triggerClass = 'w-full',
    ref = $bindable(null),
    ...triggerProps
  }: {
    items: readonly { value: string; label: string }[];
    value: string;
    /** Receives `''` when the user deselects the current option. */
    onValueChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    triggerClass?: string;
    /** The trigger element, e.g. to move focus to it. */
    ref?: HTMLElement | null;
    id?: string;
    'aria-label'?: string;
    'aria-labelledby'?: string;
    'aria-describedby'?: string;
  } = $props();
</script>

<Select type="single" {value} {onValueChange} {disabled} items={[...items]}>
  <SelectTrigger bind:ref class={triggerClass} {...triggerProps}>
    <SelectValue {placeholder} />
  </SelectTrigger>
  <SelectContent>
    {#each items as item (item.value)}
      <SelectItem value={item.value} label={item.label} />
    {/each}
  </SelectContent>
</Select>

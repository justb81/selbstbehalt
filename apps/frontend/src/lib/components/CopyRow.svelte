<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  A number the insurer asks for on the phone, with a button to copy it. A row in a card.
-->
<script lang="ts">
  import CopyIcon from '@lucide/svelte/icons/copy';
  import { toast } from 'svelte-sonner';
  import { Button } from '@selbstbehalt/ui/button';
  import { copyShownText } from '#lib/utils/copy-text.js';

  let { label, value }: { label: string; value: string } = $props();

  let shown = $state<HTMLElement | null>(null);

  async function copy() {
    if (!shown) return;
    if (await copyShownText(shown, value)) toast.success(`${label} kopiert.`);
    else toast('Kopieren nicht möglich. Der Text ist markiert, bitte selbst kopieren.');
  }
</script>

<div class="relative border-b border-border py-2 pr-16 pl-4 last:border-b-0">
  <dt class="text-sm text-muted-foreground">{label}</dt>
  <dd class="font-medium break-words">
    <span bind:this={shown}>{value}</span>
    <Button
      variant="ghost"
      size="icon"
      class="absolute inset-y-0 right-2 my-auto size-11 text-primary"
      aria-label={`${label} kopieren`}
      onclick={copy}
    >
      <CopyIcon class="size-5" />
    </Button>
  </dd>
</div>

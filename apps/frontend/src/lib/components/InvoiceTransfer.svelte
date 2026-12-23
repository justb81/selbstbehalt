<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Where the invoice asks the money to go, in the capture form (docs/architecture.md §6.1).
  Shows what the scan read as one block; the fields open only to change it. Nothing here
  stops anyone from saving, because the account is needed only when paying.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import { formatIban, normalizeIban } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import type { TransferData } from '#lib/utils/transfer.js';
  import TransferFields from './TransferFields.svelte';

  let {
    value,
    misread,
    practice,
    reference,
    disabled = false,
    onChange,
  }: {
    value: TransferData;
    /** An IBAN that was read with a wrong character. */
    misread: string | null;
    practice: string;
    reference: string;
    disabled?: boolean;
    /** Once the fields are open they count, no longer the scan. */
    onChange: (value: TransferData) => void;
  } = $props();

  let editing = $state(false);
  let fields = $state<TransferFields | null>(null);
  let heading = $state<HTMLHeadingElement | null>(null);

  const text = $derived.by(() => {
    if (misread) return 'Die IBAN wurde nicht sicher gelesen.';
    return 'Keine IBAN erkannt. Du kannst sie auch erst beim Bezahlen eingeben.';
  });

  async function edit() {
    if (!value.iban && misread) onChange({ ...value, iban: misread });
    editing = true;
    await tick();
    heading?.focus();
  }

  async function finish() {
    if (!demandValid()) return;
    editing = false;
    await tick();
    heading?.focus();
  }

  /** Whether the form can be saved; otherwise says why and goes to the field. */
  export function demandValid(): boolean {
    return fields?.demandValid() ?? true;
  }
</script>

<section class="space-y-2 rounded-md border border-border p-3" aria-labelledby="transfer-heading">
  <div class="flex items-start justify-between gap-2">
    <div class="min-w-0 space-y-0.5">
      <h3
        bind:this={heading}
        id="transfer-heading"
        tabindex="-1"
        class="text-sm font-medium outline-none"
      >
        Überweisung
      </h3>
      {#if !editing}
        {#if value.iban}
          <p class="font-semibold break-words">{value.payee_name || practice}</p>
          <p class="text-sm tabular-nums">{formatIban(normalizeIban(value.iban))}</p>
          <p class="text-sm break-words text-muted-foreground">
            {value.payment_reference || reference}
          </p>
        {:else}
          <p class="text-sm text-muted-foreground">{text}</p>
        {/if}
      {/if}
    </div>
    {#if editing}
      <Button variant="outline" class="h-11 px-4" {disabled} onclick={finish}>Fertig</Button>
    {:else if value.iban}
      <Button
        variant="ghost"
        size="icon"
        class="size-11 shrink-0 text-muted-foreground"
        aria-label="Überweisungsdaten ändern"
        {disabled}
        onclick={edit}
      >
        <PencilIcon class="size-5" />
      </Button>
    {:else}
      <Button
        variant="outline"
        class="h-11 px-4"
        aria-label={misread ? 'IBAN prüfen' : 'IBAN eingeben'}
        {disabled}
        onclick={edit}
      >
        {misread ? 'Prüfen' : 'Eingeben'}
      </Button>
    {/if}
  </div>
  {#if editing}
    <TransferFields
      bind:this={fields}
      bind:value={() => value, onChange}
      {practice}
      {reference}
      {disabled}
    />
  {/if}
</section>

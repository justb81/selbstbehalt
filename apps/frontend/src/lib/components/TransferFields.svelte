<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  IBAN, payee and reference of a transfer (docs/architecture.md §5.5), used while capturing
  an invoice and when paying it. An empty payee or reference means what the placeholder says.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { formatIban, isValidIban, normalizeIban } from '@selbstbehalt/shared';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import type { TransferData } from '#lib/utils/transfer.js';

  let {
    value = $bindable(),
    practice,
    reference,
    disabled = false,
  }: {
    value: TransferData;
    /** Who gets the money when no payee is named. */
    practice: string;
    /** What the transfer says when no reference is named. */
    reference: string;
    disabled?: boolean;
  } = $props();

  let ibanField = $state<HTMLInputElement | null>(null);
  /** Nobody is told off while still typing. */
  let checked = $state(false);

  const isWrong = $derived(!!value.iban?.trim() && !isValidIban(normalizeIban(value.iban)));

  /** In groups of four it can be compared with the paper. */
  function groupIban() {
    if (value.iban) value = { ...value, iban: formatIban(normalizeIban(value.iban)) };
  }
  onMount(groupIban);

  function checkIban() {
    checked = true;
    if (!isWrong) groupIban();
  }

  /** Whether the fields can be saved; otherwise says why and goes to the IBAN. */
  export function demandValid(): boolean {
    checked = true;
    if (isWrong) ibanField?.focus();
    return !isWrong;
  }
</script>

<div class="space-y-4">
  <div class="space-y-1.5">
    <Label for="transfer-iban">IBAN</Label>
    <Input
      bind:ref={ibanField}
      id="transfer-iban"
      value={value.iban ?? ''}
      oninput={(e) => (value = { ...value, iban: e.currentTarget.value })}
      onblur={checkIban}
      autocomplete="off"
      autocapitalize="characters"
      autocorrect="off"
      spellcheck="false"
      aria-invalid={checked && isWrong}
      aria-describedby="transfer-iban-error"
      {disabled}
      class="h-11 tabular-nums"
    />
    <p id="transfer-iban-error" role="alert" class="text-sm text-destructive empty:hidden">
      {checked && isWrong ? 'Diese IBAN stimmt nicht. Vergleiche sie mit der Rechnung.' : ''}
    </p>
  </div>
  <div class="space-y-1.5">
    <Label for="transfer-payee">Empfänger</Label>
    <Input
      id="transfer-payee"
      value={value.payee_name ?? ''}
      oninput={(e) => (value = { ...value, payee_name: e.currentTarget.value })}
      placeholder={practice}
      maxlength={70}
      autocomplete="off"
      {disabled}
      class="h-11"
    />
  </div>
  <div class="space-y-1.5">
    <Label for="transfer-reference">Verwendungszweck</Label>
    <Input
      id="transfer-reference"
      value={value.payment_reference ?? ''}
      oninput={(e) => (value = { ...value, payment_reference: e.currentTarget.value })}
      placeholder={reference}
      maxlength={140}
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck="false"
      {disabled}
      class="h-11"
    />
  </div>
</div>

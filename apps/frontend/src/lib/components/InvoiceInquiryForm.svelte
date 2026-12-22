<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The pre-worded, editable question to the practice (docs/architecture.md §5.2). The
  app sends nothing itself: the user copies or shares the text and then confirms that
  they asked. The text is assembled from the findings each time and never stored.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { InsuredPerson, InvoiceWithPositions } from '@selbstbehalt/shared';
  import { api } from '#lib/api/index.js';
  import { clarificationText, type ClarificationFinding } from '#lib/utils/clarification.js';
  import { copyFieldText } from '#lib/utils/copy-text.js';
  import { Button } from '@selbstbehalt/ui/button';
  import { Label } from '@selbstbehalt/ui/label';
  import { Textarea } from '@selbstbehalt/ui/textarea';

  let {
    invoice,
    insuredPerson,
    findings,
    busy,
    onAsked,
    onClose,
  }: {
    invoice: InvoiceWithPositions;
    insuredPerson: InsuredPerson | null;
    findings: ClarificationFinding[];
    busy: boolean;
    /** The user has asked the practice; omitted while an answer is already outstanding. */
    onAsked?: () => void;
    onClose: () => void;
  } = $props();

  /** `null` until the text is assembled. */
  let text = $state<string | null>(null);
  let field = $state<HTMLTextAreaElement | null>(null);
  let feedback = $state('');

  const canShare = typeof navigator.share === 'function';

  /** The invoice is addressed to the Versicherungsnehmer, so they are the one writing. */
  async function loadSenderName(): Promise<string | null> {
    if (!insuredPerson) return null;
    try {
      const contract = await api.contracts.get(insuredPerson.contract_id);
      return (await api.persons.get(contract.policyholder_id)).name;
    } catch {
      return null; // The text stays usable; the user completes the signature.
    }
  }

  onMount(async () => {
    const senderName = await loadSenderName();
    text = clarificationText({
      invoiceNumber: invoice.invoice_number,
      invoiceDate: invoice.invoice_date,
      findings,
      paid: invoice.status.payment === 'bezahlt',
      patientName: insuredPerson?.person_name ?? null,
      senderName,
    });
  });

  async function copy() {
    if (!field) return;
    feedback = (await copyFieldText(field))
      ? 'Text kopiert.'
      : 'Kopieren nicht möglich. Der Text ist markiert, bitte selbst kopieren.';
  }

  async function share() {
    try {
      await navigator.share({ text: text ?? '' });
    } catch {
      // Closing the share sheet rejects as well — nothing to report.
    }
  }
</script>

<div class="space-y-3 border-t border-border pt-3">
  {#if text === null}
    <p class="text-sm text-muted-foreground" role="status">Text wird vorbereitet …</p>
  {:else}
    <div class="space-y-1.5">
      <Label for="inquiry-text">Text für die Praxis</Label>
      <Textarea id="inquiry-text" bind:ref={field} bind:value={text} rows={16} />
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button variant={onAsked ? 'default' : 'outline'} onclick={copy}>Text kopieren</Button>
      {#if canShare}
        <Button variant="outline" onclick={share}>Teilen</Button>
      {/if}
      <p class="text-sm text-muted-foreground" role="status">{feedback}</p>
    </div>
    {#if onAsked}
      <p class="text-sm text-muted-foreground">
        Die App verschickt nichts. Wenn du geschrieben oder angerufen hast:
      </p>
    {/if}
  {/if}
  <div class="flex flex-wrap gap-2">
    {#if onAsked}
      <Button variant="outline" onclick={onAsked} disabled={busy || text === null}>
        Ich habe nachgefragt
      </Button>
    {/if}
    <Button variant="ghost" onclick={onClose} disabled={busy}>
      {onAsked ? 'Abbrechen' : 'Schließen'}
    </Button>
  </div>
</div>

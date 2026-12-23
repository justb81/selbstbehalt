<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The pre-worded, editable question to the practice (docs/architecture.md §5.2). The
  app sends nothing itself: the user takes the text into their mail app, copies or shares
  it, or calls, and then confirms that they asked. The text is assembled from the findings
  each time and never stored.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import CopyIcon from '@lucide/svelte/icons/copy';
  import MailIcon from '@lucide/svelte/icons/mail';
  import PhoneIcon from '@lucide/svelte/icons/phone';
  import { toast } from 'svelte-sonner';
  import type { InsuredPerson, InvoiceWithPositions, Provider } from '@selbstbehalt/shared';
  import { api } from '#lib/api/index.js';
  import {
    clarificationSubject,
    clarificationText,
    type ClarificationFinding,
  } from '#lib/utils/clarification.js';
  import { mailDraft, phoneHref } from '#lib/utils/contact-links.js';
  import { copyFieldText } from '#lib/utils/copy-text.js';
  import { Button } from '@selbstbehalt/ui/button';
  import { Label } from '@selbstbehalt/ui/label';
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import ProviderEditDialog from './ProviderEditDialog.svelte';

  let {
    invoice,
    insuredPerson,
    findings,
    busy,
    onAsked,
    onProviderChanged,
    onClose,
  }: {
    invoice: InvoiceWithPositions;
    insuredPerson: InsuredPerson | null;
    findings: ClarificationFinding[];
    busy: boolean;
    /** The user has asked the practice; omitted while an answer is already outstanding. */
    onAsked?: () => void;
    /** Phone or mail were entered; the name may have changed with them. */
    onProviderChanged: () => Promise<void>;
    onClose: () => void;
  } = $props();

  /** `null` until the text is assembled. */
  let text = $state<string | null>(null);
  let field = $state<HTMLTextAreaElement | null>(null);
  let feedback = $state('');
  /** `null` = could not be loaded: the text can still be copied. */
  let provider = $state.raw<Provider | null>(null);
  let editingProvider = $state(false);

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

  const loadProvider = (id: string | null) =>
    id ? api.providers.get(id).catch(() => null) : Promise.resolve(null);

  const reference = $derived({
    invoiceNumber: invoice.invoice_number,
    invoiceDate: invoice.invoice_date,
  });

  onMount(async () => {
    const [senderName, loaded] = await Promise.all([
      loadSenderName(),
      loadProvider(invoice.provider_id),
    ]);
    provider = loaded;
    text = clarificationText({
      ...reference,
      findings,
      paid: invoice.status.payment === 'bezahlt',
      patientName: insuredPerson?.person_name ?? null,
      senderName,
    });
  });

  const mail = $derived(
    provider?.email
      ? mailDraft(provider.email, { subject: clarificationSubject(reference), text: text ?? '' })
      : null,
  );

  async function copy(done = 'Text kopiert.') {
    if (!field) return;
    feedback = (await copyFieldText(field))
      ? done
      : 'Kopieren nicht möglich. Der Text ist markiert, bitte selbst kopieren.';
  }

  async function providerChanged(id: string) {
    provider = await loadProvider(id);
    await onProviderChanged();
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
    <div class="flex flex-wrap gap-2">
      {#if mail}
        <Button
          href={mail.href}
          variant={onAsked ? 'default' : 'outline'}
          class="h-11 w-full sm:w-auto"
          onclick={() => {
            if (!mail.complete) {
              void copy('Der Text ist zu lang für den Link und deshalb kopiert. Füge ihn ein.');
            }
          }}
        >
          <MailIcon aria-hidden="true" />
          In E-Mail öffnen
        </Button>
      {/if}
      {#if provider?.phone}
        <Button
          href={phoneHref(provider.phone)}
          variant="outline"
          class="h-11 flex-1 sm:flex-none"
          aria-label={`Anrufen, ${provider.phone}`}
        >
          <PhoneIcon aria-hidden="true" />
          <span class="tabular-nums">
            Anrufen<span class="hidden sm:inline">: {provider.phone}</span>
          </span>
        </Button>
      {/if}
      <Button
        variant={onAsked && !mail ? 'default' : 'outline'}
        class="h-11 flex-1 sm:flex-none"
        onclick={() => copy()}
      >
        <CopyIcon aria-hidden="true" />
        Text kopieren
      </Button>
      {#if canShare && !mail}
        <Button variant="outline" class="h-11 flex-1 sm:flex-none" onclick={share}>Teilen</Button>
      {/if}
    </div>
    <p class="text-sm text-muted-foreground" role="status">{feedback}</p>
    {#if provider && !provider.phone && !provider.email}
      <Button
        variant="ghost"
        class="-ml-3 h-11 px-3 text-primary"
        onclick={() => (editingProvider = true)}
      >
        Telefon oder E-Mail eintragen
      </Button>
    {/if}
    {#if onAsked}
      <p class="text-sm text-muted-foreground">
        Die App verschickt nichts. Wenn du geschrieben oder angerufen hast:
      </p>
    {/if}
  {/if}
  <div class="flex flex-wrap gap-2">
    {#if onAsked}
      <Button variant="outline" class="h-11" onclick={onAsked} disabled={busy || text === null}>
        Ich habe nachgefragt
      </Button>
    {/if}
    <Button variant="ghost" class="h-11" onclick={onClose} disabled={busy}>
      {onAsked ? 'Abbrechen' : 'Schließen'}
    </Button>
  </div>
</div>

{#if editingProvider && provider}
  {@const { id } = provider}
  <ProviderEditDialog
    {provider}
    onSaved={() => void providerChanged(id)}
    onMerged={(target) => void providerChanged(target.id)}
    onQueued={(message) => toast(message)}
    onClose={() => (editingProvider = false)}
  />
{/if}

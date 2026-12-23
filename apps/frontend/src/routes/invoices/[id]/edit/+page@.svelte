<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Rechnungsbearbeitung (issue #119): edit a saved invoice's header fields and
  positions, and re-validate positions against the Gebührenordnung. Editing is
  locked once money has moved — i.e. as soon as the invoice is paid
  (`payment = bezahlt`) or submitted (`submission ≠ nicht_eingereicht`). Those
  steps can still be undone or corrected on the invoice page (issue #230), where the
  practice and the notes also stay editable (InvoiceTextDialog).

  With `?replace=1` the page takes in the corrected invoice the practice sent
  (§6.2): it starts with the capture like a new invoice and is saved into this one. The
  camera waits for a tap here, because a correction often comes by mail.
  Two records would count the same treatment twice. Saving also answers the open
  question and keeps the previous number and total in the Verlauf.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { api, ApiError } from '#lib/api/index.js';
  import {
    loadInsuredOptions,
    loadInvoiceHistory,
    loadKnownAccounts,
    loadKnownProviders,
    type InsuredOption,
  } from '#lib/api/invoice-form-data.js';
  import {
    formatEur,
    isInvoiceLocked,
    type InvoiceWithPositions,
    type Provider,
  } from '@selbstbehalt/shared';
  import type { KnownAccount } from '#lib/utils/transfer.js';
  import { readParam } from '#lib/utils/url-state.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import InvoiceForm from '#lib/components/InvoiceForm.svelte';
  import type { FormPayload } from '#lib/components/InvoiceForm.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card, CardContent } from '@selbstbehalt/ui/card';

  const invoiceId = $derived(page.params.id as string);
  const isReplacement = $derived(readParam(page.url, 'replace', ['1']) !== null);

  let invoice = $state<InvoiceWithPositions | null>(null);
  let insuredOptions = $state<InsuredOption[]>([]);
  let providers = $state.raw<Provider[] | null>(null);
  let accounts = $state.raw<KnownAccount[]>([]);
  let loading = $state(true);
  let loadError = $state<string | null>(null);

  async function load() {
    loading = true;
    loadError = null;
    try {
      const [inv, options, knownProviders, knownAccounts] = await Promise.all([
        api.invoices.get(invoiceId),
        loadInsuredOptions(),
        loadKnownProviders(),
        loadKnownAccounts(),
      ]);
      invoice = inv;
      insuredOptions = options;
      providers = knownProviders;
      accounts = knownAccounts;
    } catch (e) {
      loadError = e instanceof ApiError || e instanceof Error ? e.message : 'Laden fehlgeschlagen.';
    } finally {
      loading = false;
    }
  }

  onMount(load);

  // The object crumb (link to the invoice) shows the real provider name.
  $effect(() => {
    if (invoice) setBreadcrumbEntity(invoiceId, invoice.provider_name);
  });

  /**
   * What a corrected invoice shares with the one it replaces. Everything printed on
   * the paper is read anew, except the date: it is mandatory, and the previous one is
   * the better guess than today.
   */
  function replacementDraft(current: InvoiceWithPositions): InvoiceWithPositions {
    return {
      ...current,
      payment_due_date: null,
      invoice_number: null,
      total_amount: 0,
      iban: null,
      payee_name: null,
      payment_reference: null,
      ocr_raw: null,
      positions: [],
    };
  }

  const heading = $derived.by(() => {
    if (isReplacement) return 'Neue Rechnung aufnehmen';
    return invoice ? `${invoice.provider_name} bearbeiten` : 'Rechnung bearbeiten';
  });

  let saving = $state(false);
  let formError = $state<string | null>(null);

  async function handleSave(payload: FormPayload) {
    if (!invoice) return;
    formError = null;
    saving = true;
    try {
      await api.invoices.update(invoice.id, {
        insured_person_id: payload.insured_person_id,
        invoice_date: payload.invoice_date,
        payment_due_date: payload.payment_due_date,
        invoice_number: payload.invoice_number,
        provider_name: payload.provider_name,
        provider_type: payload.provider_type ?? undefined,
        provider_alias: payload.provider_alias,
        rename_provider: payload.rename_provider,
        total_amount: payload.total_amount,
        ...payload.transfer,
        notes: payload.notes,
        positions: payload.positions,
        // The stored raw text belongs to the replaced paper.
        ...(isReplacement ? { ocr_raw: payload.ocr_raw } : {}),
      });
      if (isReplacement && invoice.status.clarification === 'in_klärung') {
        const number = invoice.invoice_number ? `Nr. ${invoice.invoice_number}, ` : '';
        await api.invoices.changeClarification(invoice.id, {
          status: 'geklärt',
          note: `Neue Rechnung aufgenommen (vorher ${number}${formatEur(invoice.total_amount)})`,
        });
      }
      await goto(resolve('/invoices/[id]', { id: invoice.id }));
    } catch (e) {
      formError =
        e instanceof ApiError || e instanceof Error
          ? e.message
          : 'Änderungen konnten nicht gespeichert werden.';
      saving = false;
    }
  }
</script>

<svelte:head>
  <title>{heading} · selbstbehalt</title>
</svelte:head>

<div class="container mx-auto max-w-5xl space-y-6 py-4 sm:px-4 sm:py-8">
  <h1 class="text-2xl font-bold tracking-tight">{heading}</h1>

  {#if loading}
    <LoadingState label="Rechnungsdaten werden geladen …" />
  {:else if loadError}
    <ErrorState message={loadError} onRetry={load} />
  {:else if invoice && isInvoiceLocked(invoice.status)}
    <Card>
      <CardContent class="pt-4 space-y-3">
        <p class="text-sm text-muted-foreground">
          Diese Rechnung ist schon bezahlt oder eingereicht. Auf der Rechnungsseite kannst du mit
          dem Stift Praxis und Notizen ändern. Alles andere geht erst wieder, wenn du dort den
          letzten Schritt zurücknimmst.
        </p>
        <Button variant="outline" href={resolve('/invoices/[id]', { id: invoice.id })}>
          Zur Rechnung
        </Button>
      </CardContent>
    </Card>
  {:else if invoice}
    {@const invoiceId = invoice.id}
    {#if isReplacement}
      <p class="text-sm text-muted-foreground">
        Sie ersetzt die bisherige Rechnung von {invoice.provider_name} über {formatEur(
          invoice.total_amount,
        )}.
      </p>
    {/if}
    <InvoiceForm
      mode={isReplacement ? 'create' : 'edit'}
      initialData={isReplacement ? replacementDraft(invoice) : invoice}
      {insuredOptions}
      {providers}
      {accounts}
      {saving}
      {formError}
      invoiceHistory={loadInvoiceHistory}
      onSave={handleSave}
    >
      {#snippet cancel()}
        <Button
          variant="outline"
          class="h-11 px-4"
          href={resolve('/invoices/[id]', { id: invoiceId })}
        >
          Abbrechen
        </Button>
      {/snippet}
    </InvoiceForm>
  {/if}
</div>

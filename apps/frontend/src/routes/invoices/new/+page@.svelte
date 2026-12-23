<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Rechnungserfassung (docs/architecture.md §5.2, issues #22/#26/#109): thin wrapper
  around InvoiceForm. OCR scanning and form state live in the shared component.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import type { Provider } from '@selbstbehalt/shared';
  import { api, ApiError } from '#lib/api/index.js';
  import {
    loadInsuredOptions,
    loadInvoiceHistory,
    loadKnownAccounts,
    loadKnownProviders,
    type InsuredOption,
  } from '#lib/api/invoice-form-data.js';
  import InvoiceForm from '#lib/components/InvoiceForm.svelte';
  import type { FormPayload } from '#lib/components/InvoiceForm.svelte';
  import type { KnownAccount } from '#lib/utils/transfer.js';
  import { consumeSharedFile, SHARE_CACHE_NAME } from '#lib/pwa/share-target.js';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import { Button } from '@selbstbehalt/ui/button';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';

  let insuredOptions = $state<InsuredOption[]>([]);
  let providers = $state.raw<Provider[] | null>(null);
  let accounts = $state.raw<KnownAccount[]>([]);
  let loadingPersons = $state(true);
  let loadError = $state<string | null>(null);

  async function loadPersons() {
    loadingPersons = true;
    loadError = null;
    try {
      [insuredOptions, providers, accounts] = await Promise.all([
        loadInsuredOptions(),
        loadKnownProviders(),
        loadKnownAccounts(),
      ]);
    } catch {
      loadError = 'Versicherte Personen konnten nicht geladen werden.';
    } finally {
      loadingPersons = false;
    }
  }

  onMount(loadPersons);

  // Web Share Target (issue #158): the service worker redirects a shared PDF
  // here as `?share=<id>`; pick it up from the same Cache Storage bucket it
  // was stored in, then strip the query param so a reload doesn't retry an
  // already-consumed id.
  let sharedFile = $state<File | null>(null);
  /** Read once: the parameter is gone by the time the form appears. */
  const isShared = page.url.searchParams.has('share');

  onMount(async () => {
    const shareId = page.url.searchParams.get('share');
    if (!shareId) return;
    try {
      const cache = await caches.open(SHARE_CACHE_NAME);
      sharedFile = await consumeSharedFile(shareId, cache);
    } finally {
      await goto(resolve('/invoices/new'), { replaceState: true });
    }
  });

  let saving = $state(false);
  let formError = $state<string | null>(null);

  async function handleSave(payload: FormPayload) {
    formError = null;
    saving = true;
    try {
      const invoice = await api.invoices.create({
        insured_person_id: payload.insured_person_id,
        invoice_date: payload.invoice_date,
        payment_due_date: payload.payment_due_date,
        invoice_number: payload.invoice_number,
        provider_name: payload.provider_name,
        provider_type: payload.provider_type ?? undefined,
        provider_alias: payload.provider_alias,
        total_amount: payload.total_amount,
        ...payload.transfer,
        notes: payload.notes,
        ocr_raw: payload.ocr_raw,
        positions: payload.positions.length > 0 ? payload.positions : undefined,
      });
      await goto(resolve('/invoices/[id]', { id: invoice.id }));
    } catch (e) {
      formError =
        e instanceof ApiError || e instanceof Error
          ? e.message
          : 'Rechnung konnte nicht gespeichert werden.';
      saving = false;
    }
  }
</script>

<svelte:head><title>Rechnung erfassen · selbstbehalt</title></svelte:head>

<div class="container mx-auto max-w-5xl space-y-6 py-4 sm:px-4 sm:py-8">
  <h1 class="text-2xl font-bold tracking-tight">Rechnung erfassen</h1>

  {#if loadingPersons}
    <p class="text-sm text-muted-foreground">Daten werden geladen …</p>
  {:else if loadError}
    <Alert variant="destructive">
      <AlertDescription>{loadError}</AlertDescription>
    </Alert>
  {:else if insuredOptions.length === 0}
    <EmptyState message="Noch keine versicherten Personen vorhanden.">
      {#snippet action()}
        <Button href={resolve('/family/contracts/new')}>Vertrag anlegen</Button>
      {/snippet}
    </EmptyState>
  {:else}
    <InvoiceForm
      mode="create"
      {insuredOptions}
      {providers}
      {accounts}
      {saving}
      {formError}
      {sharedFile}
      openCamera={!isShared}
      leaveHref={resolve('/')}
      invoiceHistory={loadInvoiceHistory}
      onSave={handleSave}
    >
      {#snippet cancel()}
        <Button variant="outline" class="h-11 px-4" href={resolve('/invoices')}>Abbrechen</Button>
      {/snippet}
    </InvoiceForm>
  {/if}
</div>

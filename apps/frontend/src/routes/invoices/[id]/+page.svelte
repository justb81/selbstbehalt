<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Invoice page (docs/architecture.md §5.2): loads one invoice with everything around it and
  hands it to InvoiceDetail. The layout shows the list beside it where there is room.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { loadInvoiceContext, type InvoiceContext } from '#lib/api/invoice-context.js';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InvoiceDetail from '#lib/components/InvoiceDetail.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { markInvoicesChanged } from '#lib/stores/invoice-revision.js';

  const invoiceId = $derived(page.params.id as string);

  let context = $state.raw<InvoiceContext | null>(null);
  let loadError = $state<string | null>(null);

  async function load(id: string) {
    context = null;
    loadError = null;
    try {
      await refresh(id);
    } catch (e) {
      loadError = e instanceof Error ? e.message : 'Laden fehlgeschlagen.';
    }
  }

  /** Brings in the current state while the old one stays on screen. */
  async function refresh(id: string) {
    const loaded = await loadInvoiceContext(id);
    if (id !== invoiceId) return; // Another invoice was opened in the meantime.
    context = loaded;
    // Feed the real provider name into the global breadcrumb.
    setBreadcrumbEntity(id, loaded.invoice.provider_name);
  }

  $effect(() => void load(invoiceId));

  function changed() {
    markInvoicesChanged();
    return refresh(invoiceId);
  }

  function deleted() {
    markInvoicesChanged();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, plus the list's filter
    return goto(`${resolve('/invoices')}${page.url.search}`);
  }
</script>

<svelte:head>
  <title>
    {context ? `${context.invoice.provider_name} · Rechnung` : 'Rechnung'} · selbstbehalt
  </title>
</svelte:head>

<div class="max-w-3xl min-w-0 space-y-5">
  {#if loadError || !context}
    <h1 class="text-2xl font-bold tracking-tight">Rechnung</h1>
    {#if loadError}
      <ErrorState message={loadError} onRetry={() => load(invoiceId)} />
    {:else}
      <LoadingState label="Rechnung wird geladen …" />
    {/if}
  {:else}
    {#if context.incomplete}
      <ErrorState
        variant="warning"
        message="Nicht alles rund um diese Rechnung konnte geladen werden. Ob sich Einreichen lohnt, steht deshalb vielleicht nicht hier."
        onRetry={() => load(invoiceId)}
      />
    {/if}
    <InvoiceDetail {context} onChanged={changed} onDeleted={deleted} />
  {/if}
</div>

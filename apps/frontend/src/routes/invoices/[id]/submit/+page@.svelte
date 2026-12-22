<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Submission page (docs/architecture.md §5.2): first whether submitting pays off, then the
  two things to record about it. For an invoice that is already submitted it corrects them.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { Button } from '@selbstbehalt/ui/button';
  import { api } from '#lib/api/index.js';
  import { loadInvoiceContext, type InvoiceContext } from '#lib/api/invoice-context.js';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InvoiceSubmitForm from '#lib/components/InvoiceSubmitForm.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import SubmissionVerdict from '#lib/components/SubmissionVerdict.svelte';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { settings } from '#lib/stores/settings.js';
  import { submissionVerdict } from '#lib/utils/submission-verdict.js';
  import { createRadarLookup, radarForInvoice } from '#lib/utils/today-tasks.js';

  const invoiceId = $derived(page.params.id as string);
  const invoiceHref = $derived(resolve('/invoices/[id]', { id: invoiceId }));

  let context = $state.raw<InvoiceContext | null>(null);
  let insurerName = $state<string | null>(null);
  let loadError = $state<string | null>(null);

  async function load() {
    context = null;
    loadError = null;
    try {
      const loaded = await loadInvoiceContext(invoiceId);
      if (loaded.insuredPerson) {
        // Only names the insurer; without it the page says „die Kasse".
        const contract = await api.contracts
          .get(loaded.insuredPerson.contract_id)
          .catch(() => null);
        insurerName = contract?.insurer_name ?? null;
      }
      context = loaded;
      setBreadcrumbEntity(invoiceId, loaded.invoice.provider_name);
    } catch (e) {
      loadError = e instanceof Error ? e.message : 'Laden fehlgeschlagen.';
    }
  }

  onMount(load);

  const status = $derived(context?.invoice.status);
  const isCorrection = $derived(status?.submission === 'eingereicht');
  const isOpen = $derived(
    status?.review === 'geprüft' && status.submission === 'nicht_eingereicht',
  );
  const verdict = $derived.by(() => {
    if (!context || !isOpen) return null;
    const { invoice, insuredPerson, history } = context;
    const radarOf = createRadarLookup(
      insuredPerson && history ? [insuredPerson] : [],
      history ?? [],
      {
        discountRate: $settings.discountRate,
        claimFreeProbability: $settings.claimFreeProbability,
      },
    );
    return submissionVerdict({
      invoice,
      radar: radarForInvoice(invoice, radarOf),
      insuredPerson,
      history: history ?? [],
    });
  });
</script>

<svelte:head>
  <title>{isCorrection ? 'Einreichung ändern' : 'Einreichen'} · selbstbehalt</title>
</svelte:head>

<div class="container mx-auto max-w-5xl py-4 sm:px-4 sm:py-8">
  <div class="max-w-3xl space-y-6">
    {#if context && verdict}
      <SubmissionVerdict {verdict} insuredPerson={context.insuredPerson} />
      <InvoiceSubmitForm
        invoice={context.invoice}
        {insurerName}
        keep={verdict.keep}
        {invoiceHref}
        onSaved={() => goto(invoiceHref)}
      />
    {:else}
      <h1 class="text-2xl font-bold tracking-tight">
        {isCorrection ? 'Einreichung ändern' : 'Einreichen'}
      </h1>
      {#if loadError}
        <ErrorState message={loadError} onRetry={load} />
      {:else if !context}
        <LoadingState label="Rechnung wird geladen …" />
      {:else if isCorrection && context.submission === undefined}
        <!-- An empty form would replace what is stored (issue #396). -->
        <ErrorState message="Die Einreichung konnte nicht geladen werden." onRetry={load} />
      {:else if isCorrection}
        <InvoiceSubmitForm
          invoice={context.invoice}
          submission={context.submission}
          {invoiceHref}
          onSaved={() => goto(invoiceHref)}
        />
      {:else}
        <EmptyState
          message={status?.submission === 'erstattet'
            ? 'Die Kasse hat diese Rechnung schon abgerechnet.'
            : 'Prüfe die Rechnung, bevor du sie einreichst.'}
        >
          {#snippet action()}<Button href={invoiceHref}>Zur Rechnung</Button>{/snippet}
        </EmptyState>
      {/if}
    {/if}
  </div>
</div>

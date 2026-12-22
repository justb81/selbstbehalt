<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Abrechnung eintragen" (docs/architecture.md §5.2): what the insurer's statement says
  about one submitted invoice, or the correction of what was entered.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { Button } from '@selbstbehalt/ui/button';
  import { loadInvoiceContext, type InvoiceContext } from '#lib/api/invoice-context.js';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InvoiceRefundForm from '#lib/components/InvoiceRefundForm.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';

  const invoiceId = $derived(page.params.id as string);
  const invoiceHref = $derived(resolve('/invoices/[id]', { id: invoiceId }));

  let context = $state.raw<InvoiceContext | null>(null);
  let loadError = $state<string | null>(null);

  async function load() {
    context = null;
    loadError = null;
    try {
      context = await loadInvoiceContext(invoiceId);
      setBreadcrumbEntity(invoiceId, context.invoice.provider_name);
    } catch (e) {
      loadError = e instanceof Error ? e.message : 'Laden fehlgeschlagen.';
    }
  }

  onMount(load);

  const status = $derived(context?.invoice.status);
  const title = $derived(
    status?.submission === 'erstattet' ? 'Abrechnung ändern' : 'Abrechnung eintragen',
  );
  const intro = $derived.by(() => {
    if (!context || status?.submission !== 'eingereicht') return null;
    return context.invoice.positions.every((position) => position.eligible_amount != null)
      ? 'Der erwartete Betrag steht schon drin. Stimmt er, nur speichern.'
      : 'Eingetragen ist der Rechnungsbetrag, denn was der Tarif erstattet, ist nicht bekannt.';
  });
</script>

<svelte:head><title>{title} · selbstbehalt</title></svelte:head>

<div class="container mx-auto max-w-5xl py-4 sm:px-4 sm:py-8">
  <div class="max-w-3xl space-y-5">
    <div class="space-y-1.5">
      <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
      {#if intro}<p class="text-muted-foreground">{intro}</p>{/if}
    </div>

    {#if loadError}
      <ErrorState message={loadError} onRetry={load} />
    {:else if !context}
      <LoadingState label="Rechnung wird geladen …" />
    {:else if status?.submission === 'nicht_eingereicht'}
      <EmptyState message="Eine Abrechnung gibt es erst, wenn die Rechnung eingereicht ist.">
        {#snippet action()}<Button href={invoiceHref}>Zur Rechnung</Button>{/snippet}
      </EmptyState>
    {:else if context.invoice.positions.length === 0}
      <EmptyState
        message="Diese Rechnung hat keine Positionen, denen ein Betrag zugeordnet werden kann."
      >
        {#snippet action()}<Button href={invoiceHref}>Zur Rechnung</Button>{/snippet}
      </EmptyState>
    {:else}
      {#if status?.submission === 'erstattet' && context.submission === undefined}
        <!-- Saving would replace the stored date with a guess (issue #396). -->
        <ErrorState
          message="Das gespeicherte Datum konnte nicht geladen werden. Speichern ist so lange gesperrt."
          onRetry={load}
        />
      {/if}
      <InvoiceRefundForm {context} {invoiceHref} onSaved={() => goto(invoiceHref)} />
    {/if}
  </div>
</div>

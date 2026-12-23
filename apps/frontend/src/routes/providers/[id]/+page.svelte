<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One practice (docs/architecture.md §5.2): how to reach it, who collects its money, what
  the app remembers about it, and its invoices. A practice comes into being with its first invoice, so there is no
  page to create one.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import MailIcon from '@lucide/svelte/icons/mail';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import PhoneIcon from '@lucide/svelte/icons/phone';
  import { toast } from 'svelte-sonner';
  import {
    formatEur,
    PROVIDER_TYPE_LABELS,
    type InsuredPerson,
    type InvoiceWithPositions,
    type Provider,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { api } from '#lib/api/index.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import ContactLink from '#lib/components/ContactLink.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InvoiceList from '#lib/components/InvoiceList.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import ProviderEditDialog from '#lib/components/ProviderEditDialog.svelte';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { markInvoicesChanged } from '#lib/stores/invoice-revision.js';
  import { billingServicesOf } from '#lib/utils/billing-service-groups.js';
  import { mailHref, phoneHref } from '#lib/utils/contact-links.js';
  import { NO_FILTER } from '#lib/utils/invoice-groups.js';
  import { groupByProvider } from '#lib/utils/provider-groups.js';
  import { settledTuple } from '#lib/utils/partial-load.js';

  const providerId = $derived(page.params.id as string);

  let provider = $state.raw<Provider | null>(null);
  /** All invoices, because what one means depends on the others of the year (§8.5). */
  let invoices = $state.raw<InvoiceWithPositions[] | null>(null);
  let insuredPersons = $state.raw<InsuredPerson[] | null>(null);
  let loadError = $state<string | null>(null);

  async function load(id: string) {
    provider = null;
    loadError = null;
    try {
      await refresh(id);
    } catch (e) {
      loadError = e instanceof Error ? e.message : 'Laden fehlgeschlagen.';
    }
  }

  /** Brings in the current state while the old one stays on screen. */
  async function refresh(id: string) {
    const [loaded, others] = await Promise.all([
      api.providers.get(id),
      Promise.allSettled([api.invoices.listWithPositions(), api.insured.listAll()]),
    ]);
    if (id !== providerId) return; // Another practice was opened in the meantime.
    provider = loaded;
    [invoices, insuredPersons] = settledTuple(others);
    setBreadcrumbEntity(id, loaded.name);
  }

  $effect(() => void load(providerId));

  const total = $derived(
    provider && invoices
      ? (groupByProvider([provider], invoices, { matches: () => true, includeUnused: false })[0]
          ?.total ?? 0)
      : null,
  );
  const billingServices = $derived(billingServicesOf(providerId, invoices ?? []));
  const summary = $derived.by(() => {
    if (!provider) return '';
    const { provider_type, invoice_count: count } = provider;
    return [
      provider_type && PROVIDER_TYPE_LABELS[provider_type],
      `${count || 'keine'} ${count === 1 ? 'Rechnung' : 'Rechnungen'}`,
      total ? formatEur(total) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  });

  let editing = $state(false);
  let confirmOpen = $state(false);
  let deleting = $state(false);
  let deleteError = $state<string | null>(null);

  async function saved() {
    markInvoicesChanged(); // They carry the name of the practice.
    await refresh(providerId);
    toast.success('Praxis geändert.');
  }

  function merged(target: Provider) {
    markInvoicesChanged();
    toast.success('Praxen zusammengelegt.');
    // This page is of a practice that no longer exists, so "back" must not lead here.
    void goto(resolve('/providers/[id]', { id: target.id }), { replaceState: true });
  }

  async function remove() {
    deleting = true;
    deleteError = null;
    try {
      await api.providers.remove(providerId);
      confirmOpen = false;
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, plus the view
      await goto(`${resolve('/invoices')}?group=provider`);
    } catch (e) {
      deleteError = e instanceof Error ? e.message : 'Löschen fehlgeschlagen.';
    } finally {
      deleting = false;
    }
  }
</script>

<svelte:head>
  <title>{provider ? `${provider.name} · Praxis` : 'Praxis'} · selbstbehalt</title>
</svelte:head>

<div class="container mx-auto max-w-3xl space-y-6 py-4 sm:px-4 sm:py-8">
  {#if !provider}
    <h1 class="text-2xl font-bold tracking-tight">Praxis</h1>
    {#if loadError}
      <ErrorState message={loadError} onRetry={() => load(providerId)} />
    {:else}
      <LoadingState label="Praxis wird geladen …" />
    {/if}
  {:else}
    <div class="space-y-1">
      <div class="flex items-start gap-1">
        <h1 class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words">
          {provider.name}
        </h1>
        <Button
          variant="ghost"
          class="size-11"
          aria-label="Praxis ändern"
          onclick={() => (editing = true)}
        >
          <PencilIcon class="size-5" />
        </Button>
      </div>
      <p class="text-muted-foreground tabular-nums">{summary}</p>
    </div>

    <section class="space-y-2" aria-labelledby="provider-contact">
      <h2 id="provider-contact" class="text-base font-semibold">Für Rückfragen</h2>
      {#if provider.phone || provider.email}
        <Card class="gap-0 py-0">
          {#if provider.phone}
            <ContactLink
              label="Telefon"
              text={provider.phone}
              href={phoneHref(provider.phone)}
              icon={PhoneIcon}
            />
          {/if}
          {#if provider.email}
            <ContactLink
              label="E-Mail"
              text={provider.email}
              href={mailHref(provider.email)}
              icon={MailIcon}
            />
          {/if}
        </Card>
      {:else}
        <Button variant="outline" class="h-11" onclick={() => (editing = true)}>
          Telefon oder E-Mail eintragen
        </Button>
      {/if}
    </section>

    {#if billingServices.length > 0}
      <section class="space-y-2" aria-labelledby="provider-payee">
        <h2 id="provider-payee" class="text-base font-semibold">Zahlung an</h2>
        <Card class="gap-0 py-0">
          {#each billingServices as { id, name } (id)}
            <a
              href={resolve('/billing-services/[id]', { id })}
              class="flex min-h-14 items-center justify-between gap-3 border-b border-border px-4 py-2 text-foreground no-underline last:border-b-0 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            >
              <span class="min-w-0 break-words">{name}</span>
              <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </a>
          {/each}
        </Card>
      </section>
    {/if}

    {#if provider.notes}
      <section class="space-y-1" aria-labelledby="provider-notes-heading">
        <h2 id="provider-notes-heading" class="text-base font-semibold">Notizen</h2>
        <p class="break-words whitespace-pre-line">{provider.notes}</p>
      </section>
    {/if}

    {#if provider.aliases.length > 0}
      <section class="space-y-1" aria-labelledby="provider-aliases-heading">
        <h2 id="provider-aliases-heading" class="text-base font-semibold">Wird auch erkannt als</h2>
        <p class="break-words text-muted-foreground">{provider.aliases.join(', ')}</p>
      </section>
    {/if}

    {#if invoices === null || insuredPersons === null}
      <ErrorState
        variant="warning"
        message="Die Rechnungen dieser Praxis konnten nicht geladen werden."
        onRetry={() => load(providerId)}
      />
    {:else if provider.invoice_count > 0}
      <InvoiceList
        {invoices}
        {insuredPersons}
        filter={{ ...NO_FILTER, providerId }}
        newInvoiceHref={resolve('/invoices/new')}
      />
    {:else}
      <Button variant="outline" class="h-11" onclick={() => (confirmOpen = true)}>
        Praxis löschen
      </Button>
    {/if}
  {/if}
</div>

{#if editing && provider}
  <ProviderEditDialog
    {provider}
    onSaved={() => void saved()}
    onMerged={merged}
    onQueued={(message) => toast(message)}
    onClose={() => (editing = false)}
  />
{/if}
<ConfirmDialog
  bind:open={confirmOpen}
  bind:error={deleteError}
  title="Praxis löschen?"
  description="Telefon, E-Mail, Notizen und gemerkte Schreibweisen werden gelöscht."
  busy={deleting}
  onConfirm={remove}
/>

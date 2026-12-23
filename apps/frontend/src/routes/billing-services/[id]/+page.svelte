<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One billing service (docs/architecture.md §5.2): how to reach it about a payment, the
  accounts money has gone to, and the practices it bills for. It comes into being with an
  invoice that is to be paid to it, so there is no page to create one.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import CopyIcon from '@lucide/svelte/icons/copy';
  import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import PhoneIcon from '@lucide/svelte/icons/phone';
  import { toast } from 'svelte-sonner';
  import {
    formatDate,
    formatIban,
    type BillingService,
    type InvoiceWithPositions,
    type Provider,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { api } from '#lib/api/index.js';
  import BillingServiceEditDialog from '#lib/components/BillingServiceEditDialog.svelte';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import ContactLink from '#lib/components/ContactLink.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import ProviderList from '#lib/components/ProviderList.svelte';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { markInvoicesChanged } from '#lib/stores/invoice-revision.js';
  import { paidAccounts } from '#lib/utils/billing-service-groups.js';
  import { phoneHref, shownAddress } from '#lib/utils/contact-links.js';
  import { copyShownText } from '#lib/utils/copy-text.js';
  import { NO_FILTER } from '#lib/utils/invoice-groups.js';
  import { settledTuple } from '#lib/utils/partial-load.js';

  const serviceId = $derived(page.params.id as string);

  let service = $state.raw<BillingService | null>(null);
  let invoices = $state.raw<InvoiceWithPositions[] | null>(null);
  let providers = $state.raw<Provider[] | null>(null);
  let loadError = $state<string | null>(null);

  async function load(id: string) {
    service = null;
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
      api.billingServices.get(id),
      Promise.allSettled([api.invoices.listWithPositions(), api.providers.list()]),
    ]);
    if (id !== serviceId) return; // Another one was opened in the meantime.
    service = loaded;
    [invoices, providers] = settledTuple(others);
    setBreadcrumbEntity(id, loaded.name);
  }

  $effect(() => void load(serviceId));

  const accounts = $derived(paidAccounts(serviceId, invoices ?? []));
  const shownIn: Record<string, HTMLElement | null> = $state({});
  let feedback = $state('');

  async function copyIban(iban: string) {
    const element = shownIn[iban];
    if (!element) return;
    feedback = (await copyShownText(element, iban))
      ? 'IBAN kopiert.'
      : 'Kopieren nicht möglich. Der Text ist markiert, bitte selbst kopieren.';
  }

  let editing = $state(false);
  let confirmOpen = $state(false);
  let deleting = $state(false);
  let deleteError = $state<string | null>(null);

  async function saved() {
    markInvoicesChanged(); // They carry its name as the payee.
    await refresh(serviceId);
    toast.success('Abrechnungsstelle geändert.');
  }

  function merged(target: BillingService) {
    markInvoicesChanged();
    toast.success('Abrechnungsstellen zusammengelegt.');
    // This page is of one that no longer exists, so "back" must not lead here.
    void goto(resolve('/billing-services/[id]', { id: target.id }), { replaceState: true });
  }

  async function remove() {
    deleting = true;
    deleteError = null;
    try {
      await api.billingServices.remove(serviceId);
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
  <title>
    {service ? `${service.name} · Abrechnungsstelle` : 'Abrechnungsstelle'} · selbstbehalt
  </title>
</svelte:head>

<div class="container mx-auto max-w-3xl space-y-6 py-4 sm:px-4 sm:py-8">
  {#if !service}
    <h1 class="text-2xl font-bold tracking-tight">Abrechnungsstelle</h1>
    {#if loadError}
      <ErrorState message={loadError} onRetry={() => load(serviceId)} />
    {:else}
      <LoadingState label="Abrechnungsstelle wird geladen …" />
    {/if}
  {:else}
    <div class="space-y-1">
      <div class="flex items-start gap-1">
        <h1 class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words">
          {service.name}
        </h1>
        <Button
          variant="ghost"
          class="size-11"
          aria-label="Abrechnungsstelle ändern"
          onclick={() => (editing = true)}
        >
          <PencilIcon class="size-5" />
        </Button>
      </div>
      <p class="text-muted-foreground">
        Abrechnungsstelle · {service.invoice_count || 'keine'}
        {service.invoice_count === 1 ? 'Rechnung' : 'Rechnungen'}
      </p>
    </div>

    <section class="space-y-2" aria-labelledby="service-contact">
      <h2 id="service-contact" class="text-base font-semibold">Für Fragen zur Zahlung</h2>
      {#if service.phone || service.portal_url}
        <Card class="gap-0 py-0">
          {#if service.phone}
            <ContactLink
              label="Telefon"
              text={service.phone}
              href={phoneHref(service.phone)}
              icon={PhoneIcon}
            />
          {/if}
          {#if service.portal_url}
            <ContactLink
              label="Kundenportal"
              text={shownAddress(service.portal_url)}
              href={service.portal_url}
              icon={ExternalLinkIcon}
              website
            />
          {/if}
        </Card>
      {:else}
        <Button variant="outline" class="h-11" onclick={() => (editing = true)}>
          Telefon oder Kundenportal eintragen
        </Button>
      {/if}
    </section>

    {#if accounts.length > 0}
      <section class="space-y-2" aria-labelledby="service-accounts">
        <h2 id="service-accounts" class="text-base font-semibold">Schon überwiesen an</h2>
        <Card class="gap-0 py-0">
          <ul>
            {#each accounts as { iban, paidOn } (iban)}
              <li
                class="flex min-h-14 items-center justify-between gap-3 border-b border-border py-1 pr-1 pl-4 last:border-b-0"
              >
                <span class="min-w-0">
                  <span bind:this={shownIn[iban]} class="block tabular-nums">
                    {formatIban(iban)}
                  </span>
                  {#if paidOn}
                    <span class="block text-sm text-muted-foreground tabular-nums">
                      zuletzt am {formatDate(paidOn)}
                    </span>
                  {/if}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-11 shrink-0 text-primary"
                  aria-label={`IBAN ${formatIban(iban)} kopieren`}
                  onclick={() => copyIban(iban)}
                >
                  <CopyIcon class="size-5" />
                </Button>
              </li>
            {/each}
          </ul>
        </Card>
        <p class="text-sm text-muted-foreground empty:hidden" role="status">{feedback}</p>
      </section>
    {/if}

    {#if service.notes}
      <section class="space-y-1" aria-labelledby="service-notes-heading">
        <h2 id="service-notes-heading" class="text-base font-semibold">Notizen</h2>
        <p class="break-words whitespace-pre-line">{service.notes}</p>
      </section>
    {/if}

    {#if service.invoice_count === 0}
      <Button variant="outline" class="h-11" onclick={() => (confirmOpen = true)}>
        Abrechnungsstelle löschen
      </Button>
    {:else if invoices === null || providers === null}
      <ErrorState
        variant="warning"
        message="Die Rechnungen dieser Abrechnungsstelle konnten nicht geladen werden."
        onRetry={() => load(serviceId)}
      />
    {:else}
      <section class="space-y-2" aria-labelledby="service-practices">
        <h2 id="service-practices" class="text-base font-semibold">Rechnet ab für</h2>
        <ProviderList
          {providers}
          {invoices}
          insuredPersons={[]}
          filter={{ ...NO_FILTER, billingServiceId: serviceId }}
        />
      </section>
    {/if}
  {/if}
</div>

{#if editing && service}
  <BillingServiceEditDialog
    {service}
    onSaved={() => void saved()}
    onMerged={merged}
    onQueued={(message) => toast(message)}
    onClose={() => (editing = false)}
  />
{/if}
<ConfirmDialog
  bind:open={confirmOpen}
  bind:error={deleteError}
  title="Abrechnungsstelle löschen?"
  description="Telefon, Kundenportal und Notizen werden gelöscht."
  busy={deleting}
  onConfirm={remove}
/>

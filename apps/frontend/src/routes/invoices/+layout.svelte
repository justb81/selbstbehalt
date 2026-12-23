<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Invoice list (docs/architecture.md §5.2): all invoices, sorted into sections by what
  happens next (InvoiceList). It is the whole page on `/invoices` and, where there is room,
  the left column beside an opened invoice. The form pages below `/invoices` opt out of it
  (`+page@.svelte`).

  „Nach Praxis" sums the same invoices up per practice instead (ProviderList) and names the
  billing services below (BillingServiceList). It only exists on `/invoices` itself: beside an opened invoice the list says where that one is.

  View, person and year are part of the URL and stay in it from one invoice to the next. The
  search text is not: it names practices, and a URL ends up in the browser history, which
  many people sync.
-->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import type { Snapshot } from '@sveltejs/kit';
  import { afterNavigate, goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import SearchIcon from '@lucide/svelte/icons/search';
  import XIcon from '@lucide/svelte/icons/x';
  import type {
    BillingService,
    InsuredPerson,
    InvoiceWithPositions,
    Provider,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Input } from '@selbstbehalt/ui/input';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import { invoiceRevision } from '#lib/stores/invoice-revision.js';
  import { invoiceYears, listPersons, type InvoiceFilter } from '#lib/utils/invoice-groups.js';
  import { settledTuple } from '#lib/utils/partial-load.js';
  import { readNumberParam, readParam, withParam } from '#lib/utils/url-state.js';
  import BillingServiceList from '#lib/components/BillingServiceList.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InvoiceList from '#lib/components/InvoiceList.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import OptionSelect from '#lib/components/OptionSelect.svelte';
  import ProviderList from '#lib/components/ProviderList.svelte';

  /** Select value for "no year" — bits-ui treats the empty string as "nothing chosen". */
  const ALL_YEARS = 'all';

  let { children }: { children: Snippet } = $props();

  /** The invoice shown beside the list, `null` on `/invoices` itself. */
  const openId = $derived(page.params.id ?? null);
  /** Tailwind's `lg`: below it an opened invoice has the screen to itself. */
  const hasRoom = new MediaQuery('(min-width: 64rem)');

  /** `null` = not loaded yet. */
  let invoices = $state.raw<InvoiceWithPositions[] | null>(null);
  /** `null` = did not load, kept apart from "there are none" (issue #381). */
  let insuredPersons = $state.raw<InsuredPerson[] | null>(null);
  let providers = $state.raw<Provider[] | null>(null);
  let billingServices = $state.raw<BillingService[] | null>(null);
  let hasError = $state(false);

  let query = $state('');
  let searchOpen = $state(false);
  let searchInput = $state<HTMLInputElement | null>(null);

  // Keeps the search across "open an invoice, go back" and a reload.
  export const snapshot: Snapshot<string> = {
    capture: () => query,
    restore: (value) => {
      query = value;
      searchOpen = value !== '';
    },
  };

  /** What is on screen stays there until the new state has arrived. */
  async function load() {
    const revision = $invoiceRevision;
    loadedRevision = revision;
    hasError = false;
    const [loadedInvoices, loadedPersons, loadedProviders, loadedServices] = settledTuple(
      await Promise.allSettled([
        // With positions: they decide which section an invoice belongs to (#463).
        api.invoices.listWithPositions(),
        api.insured.listAll(),
        api.providers.list(),
        api.billingServices.list(),
      ]),
    );
    if (revision !== loadedRevision) return; // Changed again, a newer load is running.
    hasError = loadedInvoices === null;
    invoices = loadedInvoices;
    insuredPersons = loadedPersons;
    providers = loadedProviders;
    billingServices = loadedServices;
  }

  // Loads what is seen: on a phone not before the list itself is opened.
  let loadedRevision: number | null = null;
  $effect(() => {
    const visible = openId === null || hasRoom.current;
    if (visible && $invoiceRevision !== loadedRevision) untrack(() => void load());
  });

  const persons = $derived(listPersons(insuredPersons ?? []));
  const years = $derived(invoiceYears(invoices ?? []));
  const yearItems = $derived([
    { value: ALL_YEARS, label: 'Alle Jahre' },
    ...years.map((year) => ({ value: String(year), label: String(year) })),
  ]);
  const byProvider = $derived(
    openId === null && readParam(page.url, 'group', ['provider']) !== null,
  );
  const filter = $derived<InvoiceFilter>({
    providerId: null,
    billingServiceId: null,
    personId: readParam(
      page.url,
      'person',
      persons.map((person) => person.id),
    ),
    year: readNumberParam(page.url, 'year', years),
    query,
  });

  // `replaceState`: a changed view is no history entry, "back" leaves the page (ADR-0019).
  function setParam(key: 'group' | 'person' | 'year', value: string | null) {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string update
    void goto(withParam(page.url, key, value), { replaceState: true, reset: false });
  }

  async function toggleSearch() {
    searchOpen = !searchOpen;
    if (searchOpen) {
      await tick();
      searchInput?.focus();
    } else {
      query = '';
    }
  }

  // ---- The column beside an invoice scrolls on its own ----
  let column = $state<HTMLElement | null>(null);

  async function revealOpened() {
    await tick();
    const row = column?.querySelector('[aria-current="page"]')?.getBoundingClientRect();
    const box = column?.getBoundingClientRect();
    // Only the column moves; `scrollIntoView` would take the page along.
    if (row && box && (row.top < box.top || row.bottom > box.bottom)) {
      column?.scrollBy({ top: row.top - box.top - box.height / 3 });
    }
  }
  afterNavigate(revealOpened);
  $effect(() => {
    if (invoices) void untrack(revealOpened);
  });
</script>

{#snippet personChip(id: string | null, label: string, name: string)}
  {@const active = filter.personId === id}
  <Button
    variant="outline"
    class={cn('h-11 rounded-full px-4', active && 'border-primary bg-primary/10 font-semibold')}
    aria-pressed={active}
    aria-label={name}
    onclick={() => setParam('person', id)}
  >
    {label}
  </Button>
{/snippet}

{#snippet viewButton(group: 'provider' | null, label: string)}
  {@const active = byProvider === (group !== null)}
  <Button
    variant="ghost"
    class={cn('h-11 flex-1', active && 'bg-background font-semibold shadow-sm hover:bg-background')}
    aria-pressed={active}
    onclick={() => setParam('group', group)}
  >
    {label}
  </Button>
{/snippet}

{#snippet list()}
  <div class="flex items-center gap-2">
    <svelte:element
      this={openId === null ? 'h1' : 'h2'}
      id="invoices-heading"
      class="flex-1 text-2xl font-bold tracking-tight"
    >
      Rechnungen
    </svelte:element>
    {#if !hasError && invoices && invoices.length > 0}
      {#if years.length > 1}
        <OptionSelect
          aria-label="Rechnungsjahr"
          triggerClass="h-11! rounded-full px-4"
          value={filter.year === null ? ALL_YEARS : String(filter.year)}
          onValueChange={(value) => setParam('year', value === ALL_YEARS ? null : value)}
          items={yearItems}
        />
      {/if}
      <Button
        variant="ghost"
        class="size-11"
        aria-label={searchOpen ? 'Suche schließen' : 'Suchen'}
        aria-expanded={searchOpen}
        onclick={toggleSearch}
      >
        {#if searchOpen}<XIcon class="size-5" />{:else}<SearchIcon class="size-5" />{/if}
      </Button>
    {/if}
  </div>

  {#if hasError}
    <ErrorState message="Rechnungen konnten nicht geladen werden." onRetry={load} />
  {:else if !invoices}
    <LoadingState label="Rechnungen werden geladen …" />
  {:else}
    {#if insuredPersons === null}
      <ErrorState
        variant="warning"
        message="Die versicherten Personen konnten nicht geladen werden. Der Filter nach Person fehlt, und ob sich Einreichen lohnt, steht nicht hier."
        onRetry={load}
      />
    {/if}

    {#if openId === null && invoices.length > 0}
      <div class="flex gap-1 rounded-lg bg-muted p-1 sm:max-w-sm" role="group" aria-label="Ansicht">
        {@render viewButton(null, 'Nach Stand')}
        {@render viewButton('provider', 'Nach Praxis')}
      </div>
    {/if}

    {#if searchOpen}
      <Input
        bind:ref={searchInput}
        bind:value={query}
        type="search"
        class="h-11 [&::-webkit-search-cancel-button]:hidden"
        aria-label="Rechnungen durchsuchen"
        placeholder="Praxis, Fachrichtung oder Nummer"
      />
    {/if}

    {#if persons.length > 1}
      <div class="flex flex-wrap gap-2" role="group" aria-label="Person">
        {@render personChip(null, 'Alle', 'Alle Personen')}
        {#each persons as person (person.id)}
          {@render personChip(person.id, person.shortName, person.name)}
        {/each}
      </div>
    {/if}

    {#if !byProvider}
      <InvoiceList
        {invoices}
        insuredPersons={insuredPersons ?? []}
        {filter}
        {openId}
        search={page.url.search}
        headingLevel={openId === null ? 2 : 3}
        newInvoiceHref={resolve('/invoices/new')}
      />
    {:else if providers}
      <ProviderList {providers} {invoices} insuredPersons={insuredPersons ?? []} {filter} />
      {#if billingServices}
        <BillingServiceList
          {billingServices}
          {invoices}
          insuredPersons={insuredPersons ?? []}
          {filter}
        />
      {:else}
        <ErrorState
          variant="warning"
          message="Die Abrechnungsstellen konnten nicht geladen werden."
          onRetry={load}
        />
      {/if}
    {:else}
      <ErrorState message="Die Praxen konnten nicht geladen werden." onRetry={load} />
    {/if}
  {/if}
{/snippet}

<div
  class={cn(
    'container mx-auto max-w-5xl py-4 sm:px-4 sm:py-8',
    openId !== null && 'lg:grid lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start lg:gap-8',
  )}
>
  <section
    bind:this={column}
    aria-labelledby="invoices-heading"
    class={cn(
      'space-y-4',
      openId !== null &&
        'hidden lg:sticky lg:top-18 lg:-m-1 lg:block lg:max-h-[calc(100dvh-5rem)] lg:overflow-y-auto lg:p-1',
    )}
  >
    {@render list()}
  </section>
  {@render children()}
</div>

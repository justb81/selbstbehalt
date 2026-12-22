<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Invoice list (docs/architecture.md §5.2): all invoices, sorted into sections by what
  happens next (InvoiceList). Person and year are part of the URL. The search text is not:
  it names practices, and a URL ends up in the browser history, which many people sync.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Snapshot } from '@sveltejs/kit';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import SearchIcon from '@lucide/svelte/icons/search';
  import XIcon from '@lucide/svelte/icons/x';
  import type { InsuredPerson, InvoiceWithPositions } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Input } from '@selbstbehalt/ui/input';
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
  } from '@selbstbehalt/ui/select';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import { invoiceYears, listPersons, type InvoiceFilter } from '#lib/utils/invoice-groups.js';
  import { settledTuple } from '#lib/utils/partial-load.js';
  import { readNumberParam, readParam, withParam } from '#lib/utils/url-state.js';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InvoiceList from '#lib/components/InvoiceList.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';

  /** Select value for "no year" — bits-ui treats the empty string as "nothing chosen". */
  const ALL_YEARS = 'all';

  let invoices = $state<InvoiceWithPositions[]>([]);
  /** `null` = did not load, kept apart from "there are none" (issue #381). */
  let insuredPersons = $state<InsuredPerson[] | null>(null);
  let loading = $state(true);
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

  async function load() {
    loading = true;
    hasError = false;
    const [loadedInvoices, loadedPersons] = settledTuple(
      await Promise.allSettled([
        // With positions: they decide which section an invoice belongs to (#463).
        api.invoices.listWithPositions(),
        api.insured.listAll(),
      ]),
    );
    hasError = loadedInvoices === null;
    invoices = loadedInvoices ?? [];
    insuredPersons = loadedPersons;
    loading = false;
  }

  onMount(load);

  const persons = $derived(listPersons(insuredPersons ?? []));
  const years = $derived(invoiceYears(invoices));
  const yearItems = $derived([
    { value: ALL_YEARS, label: 'Alle Jahre' },
    ...years.map((year) => ({ value: String(year), label: String(year) })),
  ]);
  const filter = $derived<InvoiceFilter>({
    personId: readParam(
      page.url,
      'person',
      persons.map((person) => person.id),
    ),
    year: readNumberParam(page.url, 'year', years),
    query,
  });

  // `replaceState`: a changed filter is no history entry, "back" leaves the page (ADR-0019).
  function setFilter(key: 'person' | 'year', value: string | null) {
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
</script>

<svelte:head><title>Rechnungen · selbstbehalt</title></svelte:head>

{#snippet personChip(id: string | null, label: string, name: string)}
  {@const active = filter.personId === id}
  <Button
    variant="outline"
    class={cn('h-11 rounded-full px-4', active && 'border-primary bg-primary/10 text-primary')}
    aria-pressed={active}
    aria-label={name}
    onclick={() => setFilter('person', id)}
  >
    {label}
  </Button>
{/snippet}

<div class="container mx-auto max-w-5xl space-y-4 py-4 sm:px-4 sm:py-8">
  <div class="flex items-center gap-2">
    <h1 class="flex-1 text-2xl font-bold tracking-tight">Rechnungen</h1>
    {#if !loading && !hasError && invoices.length > 0}
      {#if years.length > 1}
        <Select
          type="single"
          value={filter.year === null ? ALL_YEARS : String(filter.year)}
          onValueChange={(value: string) => setFilter('year', value === ALL_YEARS ? null : value)}
          items={yearItems}
        >
          <SelectTrigger class="h-11! rounded-full px-4" aria-label="Rechnungsjahr">
            <SelectValue placeholder="Alle Jahre" />
          </SelectTrigger>
          <SelectContent>
            {#each yearItems as item (item.value)}
              <SelectItem value={item.value} label={item.label} />
            {/each}
          </SelectContent>
        </Select>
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

  {#if loading}
    <LoadingState label="Rechnungen werden geladen …" />
  {:else if hasError}
    <ErrorState
      title="Fehler beim Laden"
      message="Rechnungen konnten nicht geladen werden."
      onRetry={load}
    />
  {:else}
    {#if insuredPersons === null}
      <ErrorState
        variant="warning"
        message="Die versicherten Personen konnten nicht geladen werden. Der Filter nach Person fehlt, und ob sich Einreichen lohnt, steht nicht hier."
        onRetry={load}
      />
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

    <InvoiceList
      {invoices}
      insuredPersons={insuredPersons ?? []}
      {filter}
      newInvoiceHref={resolve('/invoices/new')}
    />
  {/if}
</div>

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Everything below „Familie" (docs/architecture.md §5.2). Loads persons, contracts and
  invoices once for all of its pages (`Family`) and shows the list: as the whole page on
  `/family` and, where there is room, beside an opened person or contract. The forms take
  the page for themselves.
-->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { page } from '$app/state';
  import { cn } from '@selbstbehalt/ui/utils';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import FamilyList from '#lib/components/FamilyList.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import { Family, setFamily } from '#lib/stores/family.svelte.js';

  let { children }: { children: Snippet } = $props();

  const family = setFamily(new Family(new Date()));
  onMount(() => void family.load());

  /** The person or contract shown beside the list, `null` on `/family` itself. */
  const openId = $derived(page.params.id ?? null);
  const routeId = $derived(page.route.id ?? '');
  const isForm = $derived(
    /\/(?:new|premiums|benefits\/\[category\]|bre\/\[insuredId\])$/.test(routeId),
  );
  /** What the page is about while its data is missing. */
  const title = $derived(
    routeId === '/family/new'
      ? 'Person aufnehmen'
      : routeId.startsWith('/family/contracts/')
        ? 'Vertrag'
        : 'Person',
  );
</script>

{#snippet content()}
  {#if routeId === '/family' || family.complete}
    {@render children()}
  {:else}
    <div class="space-y-6">
      <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
      {#if family.loaded}
        <ErrorState
          message="Die Daten konnten nicht geladen werden."
          onRetry={() => family.load()}
        />
      {:else}
        <LoadingState label="Daten werden geladen …" />
      {/if}
    </div>
  {/if}
{/snippet}

{#if isForm}
  <div class="container mx-auto max-w-3xl py-4 sm:px-4 sm:py-8">{@render content()}</div>
{:else}
  <div
    class={cn(
      'container mx-auto max-w-5xl py-4 sm:px-4 sm:py-8',
      openId !== null && 'lg:grid lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start lg:gap-8',
    )}
  >
    <section
      aria-label="Familie"
      class={cn(
        'space-y-4',
        openId !== null &&
          'hidden lg:sticky lg:top-18 lg:-m-1 lg:block lg:max-h-[calc(100dvh-5rem)] lg:overflow-y-auto lg:p-1',
      )}
    >
      <FamilyList {family} {openId} />
    </section>
    {@render content()}
  </div>
{/if}

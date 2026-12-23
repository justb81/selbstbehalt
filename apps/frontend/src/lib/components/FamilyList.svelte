<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The list of „Familie" (docs/architecture.md §5.2): everyone in the household with what
  the insurance costs and whether submitting pays off this year, and the contracts below.
  The whole page on `/family`, the left column beside an opened person or contract.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import {
    TARIFF_COMPONENT_SHORT_LABELS,
    formatEur,
    leistungsjahrOf,
    type Contract,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import { settings } from '#lib/stores/settings.js';
  import type { Family } from '#lib/stores/family.svelte.js';
  import {
    coveragesOfYear,
    missingForRefund,
    monthlyPremiumOf,
    type FamilyMember,
  } from '#lib/utils/family.js';
  import { awaitsSettlement, createRadarLookup } from '#lib/utils/today-tasks.js';
  import { yearStatus } from '#lib/utils/year-status.js';
  import EmptyState from './EmptyState.svelte';
  import ErrorState from './ErrorState.svelte';
  import LoadingState from './LoadingState.svelte';
  import YearBar from './YearBar.svelte';

  let {
    family,
    openId,
  }: {
    family: Family;
    /** The person or contract shown beside the list, `null` on `/family` itself. */
    openId: string | null;
  } = $props();

  const asOf = $derived(family.asOf);
  const year = $derived(leistungsjahrOf(asOf));
  const members = $derived(family.members);
  const contracts = $derived(
    (family.contracts ?? []).toSorted((a, b) => a.insurer_name.localeCompare(b.insurer_name, 'de')),
  );

  /** The covers are only known when both halves of them have arrived. */
  const coversKnown = $derived(family.insuredPersons !== null && family.contracts !== null);
  const total = $derived(
    coversKnown
      ? monthlyPremiumOf(
          members.flatMap(({ coverages }) => coverages),
          asOf,
        )
      : null,
  );

  const radarOf = $derived(
    family.insuredPersons && family.invoices
      ? createRadarLookup(family.insuredPersons, family.invoices, {
          discountRate: $settings.discountRate,
          claimFreeProbability: $settings.claimFreeProbability,
          asOf,
        })
      : null,
  );

  /** One line per cover with something to weigh up, usually exactly one. */
  function yearLines({ coverages }: FamilyMember) {
    const ofYear = coveragesOfYear(coverages, year);
    return ofYear.flatMap(({ insured, contract }) => {
      const radar = radarOf?.(insured.id, year);
      if (!radar) return [];
      const awaitingSettlement = awaitsSettlement(family.invoices ?? [], insured.id, year);
      return {
        id: insured.id,
        insurer: ofYear.length > 1 ? contract.insurer_name : null,
        missing: missingForRefund(insured),
        status: yearStatus(radar, { awaitingSettlement, isOver: false }),
      };
    });
  }

  function coverSummary({ coverages }: FamilyMember): string {
    if (!coversKnown) return '—';
    const kinds = coverages
      .filter(({ ended }) => !ended)
      .flatMap(({ insured }) => insured.components.map(({ kind }) => kind));
    if (kinds.length === 0) return 'Nicht versichert';
    return [...new Set(kinds)].map((kind) => TARIFF_COMPONENT_SHORT_LABELS[kind]).join(', ');
  }

  function insuredOn(contract: Contract): string {
    if (!coversKnown || family.persons === null) return '—';
    const names = members
      .filter(({ coverages }) => coverages.some((cover) => cover.contract.id === contract.id))
      .map(({ shortName }) => shortName);
    return names.join(', ') || 'noch niemand';
  }

  /** Two contracts with one insurer are told apart by their number. */
  const numberOf = (contract: Contract) =>
    contracts.some((c) => c.id !== contract.id && c.insurer_name === contract.insurer_name)
      ? contract.contract_number
      : null;

  const rowClass =
    'text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset aria-[current=page]:bg-primary/10';
</script>

<div class="space-y-1">
  <svelte:element
    this={openId === null ? 'h1' : 'h2'}
    class={cn('text-2xl font-bold tracking-tight', openId !== null && 'pt-1.5')}
  >
    Familie
  </svelte:element>
  {#if total !== null && total > 0}
    <p class="text-muted-foreground tabular-nums">{formatEur(total)} im Monat</p>
  {/if}
</div>

{#if !family.loaded}
  <LoadingState label="Familie wird geladen …" />
{:else if family.persons === null}
  <ErrorState message="Die Personen konnten nicht geladen werden." onRetry={() => family.load()} />
{:else if members.length === 0 && contracts.length === 0}
  <EmptyState message="Noch niemand aufgenommen.">
    {#snippet action()}
      <Button class="h-11 px-4" href={resolve('/family/persons/new')}>
        Erste Person aufnehmen
      </Button>
    {/snippet}
  </EmptyState>
{:else}
  {#if !coversKnown}
    <ErrorState
      variant="warning"
      message="Die Versicherungen konnten nicht geladen werden. Beiträge und Verträge fehlen deshalb."
      onRetry={() => family.load()}
    />
  {:else if family.invoices === null}
    <ErrorState
      variant="warning"
      message="Die Rechnungen konnten nicht geladen werden. Ob sich Einreichen lohnt, steht deshalb nicht hier."
      onRetry={() => family.load()}
    />
  {/if}

  {#if members.length > 0}
    <Card class="gap-0 overflow-hidden py-0">
      <ul>
        {#each members as member (member.id)}
          {@const premium = monthlyPremiumOf(member.coverages, asOf)}
          <li class="border-b border-border last:border-b-0">
            <a
              href={resolve('/family/persons/[id]', { id: member.id })}
              aria-current={openId === member.id ? 'page' : undefined}
              class={cn('block space-y-2 px-4 py-3', rowClass)}
            >
              <span class="flex items-center gap-3">
                <span class="min-w-0 flex-1">
                  <span class="block text-base font-semibold break-words">{member.shortName}</span>
                  <span class="block text-sm text-muted-foreground">{coverSummary(member)}</span>
                </span>
                {#if premium > 0}
                  <span class="shrink-0 font-semibold tabular-nums">{formatEur(premium)}</span>
                {/if}
                <ChevronRightIcon
                  class="size-5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </span>
              {#each yearLines(member) as { id, insurer, missing, status } (id)}
                <span class="block">
                  {#if insurer}
                    <span class="block text-sm text-muted-foreground">{insurer}</span>
                  {/if}
                  <YearBar {status} />
                  <span
                    class="flex flex-wrap justify-between gap-x-3 text-sm text-muted-foreground tabular-nums"
                  >
                    {#if missing}
                      <span class="text-warning">{missing}</span>
                    {:else}
                      <span>{status.collected}</span>
                      <span>{status.short}</span>
                    {/if}
                  </span>
                </span>
              {/each}
            </a>
          </li>
        {/each}
      </ul>
    </Card>
  {/if}

  <Button
    variant="ghost"
    class="-ml-3 h-11 px-3 text-primary"
    href={resolve('/family/persons/new')}
  >
    + Person aufnehmen
  </Button>

  {#if family.contracts !== null}
    <section class="space-y-2" aria-labelledby="family-contracts">
      <svelte:element
        this={openId === null ? 'h2' : 'h3'}
        id="family-contracts"
        class="text-base font-semibold"
      >
        Verträge
      </svelte:element>
      {#if contracts.length > 0}
        <Card class="gap-0 overflow-hidden py-0">
          <ul>
            {#each contracts as contract (contract.id)}
              {@const number = numberOf(contract)}
              <li class="border-b border-border last:border-b-0">
                <a
                  href={resolve('/family/contracts/[id]', { id: contract.id })}
                  aria-current={openId === contract.id ? 'page' : undefined}
                  class={cn('flex min-h-13 items-center gap-3 px-4 py-3', rowClass)}
                >
                  <span class="min-w-0 flex-1 font-semibold break-words">
                    {contract.insurer_name}
                    {#if number}
                      <span class="block text-sm font-normal text-muted-foreground">{number}</span>
                    {/if}
                  </span>
                  <span class="min-w-0 text-right text-muted-foreground">
                    {insuredOn(contract)}
                  </span>
                  <ChevronRightIcon
                    class="size-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </a>
              </li>
            {/each}
          </ul>
        </Card>
      {/if}
      <Button
        variant="ghost"
        class="-ml-3 h-11 px-3 text-primary"
        href={resolve('/family/contracts/new')}
      >
        + Vertrag
      </Button>
    </section>
  {/if}
{/if}

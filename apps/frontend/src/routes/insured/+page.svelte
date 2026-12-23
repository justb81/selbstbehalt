<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Versicherte Personen — Listenansicht (docs/architecture.md §5.2, issue #134):
  Alle versicherten Personen über alle Verträge, gruppiert nach Vertrag.
  Zentraler Einstieg: BRE-Staffel und Günstigerprüfung je Person unter /insured/[id].
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { api } from '#lib/api/index.js';
  import {
    formatEur,
    insuredPersonLabel,
    monthlyPremiumAt,
    tariffSummary,
    type Contract,
    type InsuredPerson,
  } from '@selbstbehalt/shared';
  import BRETracker from '#lib/components/BRETracker.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import { Badge } from '#lib/components/ui/badge/index.js';

  interface ContractGroup {
    contract: Contract;
    /** `null` = nicht geladen, `[]` = wirklich keine — nie dasselbe (issue #396). */
    insuredPersons: InsuredPerson[] | null;
  }

  const asOf = new Date();
  let groups = $state<ContractGroup[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let groupWarning = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    groupWarning = null;
    try {
      const contracts = await api.contracts.list();
      // Ein flacher Request über alle Verträge (#463) statt eines Lookups je
      // Vertrag; gruppiert wird client-seitig. Separat gefangen: scheitert er,
      // bleiben die Verträge mit `insuredPersons = null` sichtbar — früher ließ
      // ein `.catch(() => [])` plus `.filter(länge > 0)` den **ganzen Vertrag**
      // aus der Liste fallen, und beim einzigen Vertrag behauptete die Seite,
      // es gäbe keine versicherten Personen (issue #396).
      let insuredByContract: Map<string, InsuredPerson[]> | null = null;
      try {
        const insured = await api.insured.listAll();
        insuredByContract = new Map(
          contracts.map((c) => [c.id, insured.filter((ip) => ip.contract_id === c.id)] as const),
        );
      } catch {
        groupWarning = 'Die versicherten Personen konnten nicht geladen werden.';
      }
      groups = contracts
        .map((c) => ({ contract: c, insuredPersons: insuredByContract?.get(c.id) ?? null }))
        // Nur wirklich leere Verträge fliegen raus; gescheiterte bleiben sichtbar.
        .filter((g) => g.insuredPersons === null || g.insuredPersons.length > 0);
    } catch {
      error = 'Versicherte Personen konnten nicht geladen werden.';
    } finally {
      loading = false;
    }
  }

  onMount(load);
</script>

<svelte:head><title>Versicherte · selbstbehalt</title></svelte:head>

<div class="container mx-auto max-w-5xl space-y-6 py-4 sm:px-4 sm:py-8">
  <div class="space-y-1">
    <h1 class="text-2xl font-bold tracking-tight">Versicherte</h1>
    <p class="text-sm text-muted-foreground">
      Alle versicherten Personen mit Tarif, BRE-Staffel und Günstigerprüfung.
    </p>
  </div>

  {#if loading}
    <LoadingState label="Versicherte werden geladen …" />
  {:else if error}
    <ErrorState message={error} onRetry={load} />
  {:else if groups.length === 0 && !groupWarning}
    <EmptyState message="Noch keine versicherten Personen vorhanden.">
      {#snippet action()}
        <p class="text-sm text-muted-foreground">
          Versicherte Personen werden im <a
            href={resolve('/contracts')}
            class="underline hover:text-primary"
          >
            Vertrag
          </a> angelegt.
        </p>
      {/snippet}
    </EmptyState>
  {:else}
    {#if groupWarning}
      <ErrorState variant="warning" message={groupWarning} onRetry={load} />
    {/if}
    <div class="space-y-8">
      {#each groups as group (group.contract.id)}
        <div class="space-y-3">
          <div class="flex items-center gap-3">
            <a
              href={resolve('/contracts/[id]', { id: group.contract.id })}
              class="text-sm font-semibold hover:underline hover:text-primary"
            >
              {group.contract.insurer_name}
            </a>
            {#if group.insuredPersons === null}
              <Badge variant="secondary" class="text-xs">
                —<span class="sr-only"> Anzahl nicht verfügbar</span>
              </Badge>
            {:else}
              <Badge variant="secondary" class="text-xs">
                {group.insuredPersons.length}
                {group.insuredPersons.length === 1 ? 'Person' : 'Personen'}
              </Badge>
            {/if}
          </div>
          {#if group.insuredPersons === null}
            <EmptyState compact message="Versicherte Personen konnten nicht geladen werden." />
          {:else}
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {#each group.insuredPersons as ip (ip.id)}
                <div class="space-y-2">
                  <div class="flex items-baseline justify-between gap-2 px-1">
                    <div class="flex items-baseline gap-2 min-w-0">
                      <a
                        href={resolve('/insured/[id]', { id: ip.id })}
                        class="font-medium text-sm hover:text-primary hover:underline transition-colors"
                      >
                        {insuredPersonLabel(ip)}
                      </a>
                      <span class="text-xs text-muted-foreground truncate">
                        {tariffSummary(ip.components)}
                      </span>
                    </div>
                    <span class="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {formatEur(monthlyPremiumAt(ip.components, asOf))} / Monat
                    </span>
                  </div>
                  <BRETracker
                    insuredPerson={ip}
                    compact={true}
                    href={resolve('/insured/[id]', { id: ip.id })}
                  />
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

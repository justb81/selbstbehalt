<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Versicherte Person — Detailansicht (docs/architecture.md §5.2, issue #134):
  Zentraler Knoten für eine versicherte Person: KVNR, Tarifbausteine, BRE-Staffel,
  Günstigerprüfungs-Verdikt je Leistungsjahr und Rechnungsliste.
-->
<script lang="ts">
  import EmptyState from '#lib/components/EmptyState.svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { api, ApiError } from '#lib/api/index.js';
  import {
    formatDate,
    formatEur,
    insuredPersonLabel,
    leistungsjahrOf,
    monthlyPremiumAt,
    type Contract,
    type InsuredPerson,
    type InvoiceWithPositions,
    type Person,
    type TariffComponent,
  } from '@selbstbehalt/shared';
  import { settings } from '#lib/stores/settings.js';
  import { toast } from 'svelte-sonner';
  import { aggregateByYear } from '#lib/utils/guenstiger-pruefung.js';
  import { radarForPerson } from '#lib/utils/selbstbehalt-radar.js';
  import BRETracker from '#lib/components/BRETracker.svelte';
  import SelbstbehaltRadar from '#lib/components/SelbstbehaltRadar.svelte';
  import GCPCard from '#lib/components/GCPCard.svelte';
  import InvoiceList from '#lib/components/InvoiceList.svelte';
  import LoadingState from '#lib/components/LoadingState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import TariffComponentDialog from '#lib/components/TariffComponentDialog.svelte';
  import TariffComponentList from '#lib/components/TariffComponentList.svelte';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { Button } from '@selbstbehalt/ui/button';
  import { Separator } from '@selbstbehalt/ui/separator';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { partialFailureMessage, settledTuple } from '#lib/utils/partial-load.js';

  const insuredId = $derived(page.params.id as string);

  let insuredPerson = $state<InsuredPerson | null>(null);
  let contract = $state<Contract | null>(null);
  let policyholder = $state<Person | null>(null);
  let invoices = $state<InvoiceWithPositions[]>([]);
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  let partialWarning = $state<string | null>(null);

  async function load() {
    loading = true;
    loadError = null;
    partialWarning = null;
    try {
      // The versicherte Person is the spine — without it there is no page.
      const ip = await api.insured.get(insuredId);
      insuredPerson = ip;

      // The other three are independent: settled, not `all`, so a failing
      // Vertrag or Personenliste no longer blanks the whole detail view
      // (issue #381). `listWithPositions` fetches the invoices *with* their line
      // items in one request — the GP aggregation needs positions, which used to
      // mean an `invoices.get` per invoice (#463).
      const settled = await Promise.allSettled([
        api.contracts.get(ip.contract_id),
        api.persons.list(),
        api.invoices.listWithPositions({ insured_person_id: ip.id }),
      ]);
      const [c, persons, invList] = settledTuple(settled);
      contract = c;
      policyholder =
        c && persons ? (persons.find((p) => p.id === c.policyholder_id) ?? null) : null;
      invoices = invList ?? [];
      partialWarning = partialFailureMessage(
        settled.filter((r) => r.status === 'rejected').length,
        settled.length,
        'Angaben zu dieser versicherten Person',
      );
    } catch (e) {
      loadError = e instanceof ApiError || e instanceof Error ? e.message : 'Laden fehlgeschlagen.';
    } finally {
      loading = false;
    }
  }

  onMount(load);

  // Feed the person's name into the global breadcrumb once it has loaded.
  $effect(() => {
    if (insuredPerson) {
      setBreadcrumbEntity(insuredId, insuredPersonLabel(insuredPerson));
    }
  });

  let adding = $state(false);

  /** A new component still lacks its benefits, which are entered on its own page. */
  function openComponent({ id: componentId }: TariffComponent) {
    void goto(resolve('/insured/[id]/components/[componentId]', { id: insuredId, componentId }));
  }

  // The Leistungsjahre with invoices, most recent first, and the current one for the radar
  // (#234): both views come from the same aggregation and the same engine (§8.5.1).
  const asOf = new Date();
  const currentYear = leistungsjahrOf(asOf);
  const radars = $derived.by(() => {
    const person = insuredPerson;
    if (!person) return [];
    const aggregates = aggregateByYear(invoices, person.components);
    return aggregates
      .toSorted((a, b) => b.year - a.year)
      .map(({ year }) => radarForPerson(person, aggregates, year, $settings, asOf));
  });
  const currentRadar = $derived(
    insuredPerson &&
      (radars.find(({ year }) => year === currentYear) ??
        radarForPerson(insuredPerson, [], currentYear, $settings, asOf)),
  );
</script>

<svelte:head>
  <title>
    {insuredPerson ? `${insuredPersonLabel(insuredPerson)} · Versicherte` : 'Versicherte Person'} · selbstbehalt
  </title>
</svelte:head>

<div class="container mx-auto max-w-5xl space-y-6 py-4 sm:px-4 sm:py-8">
  {#if loading}
    <LoadingState label="Daten werden geladen …" />
  {:else if loadError}
    <ErrorState message={loadError} onRetry={load} />
  {:else if insuredPerson}
    <!-- Header -->
    <h1 class="text-2xl font-bold tracking-tight">{insuredPersonLabel(insuredPerson)}</h1>

    {#if partialWarning}
      <ErrorState variant="warning" message={partialWarning} onRetry={load} />
    {/if}

    <!-- Key facts -->
    <div class="flex flex-wrap gap-3 text-sm">
      {#if insuredPerson.kvnr}
        <Badge variant="secondary">KVNR: {insuredPerson.kvnr}</Badge>
      {/if}
      <Badge variant="outline">
        {formatEur(monthlyPremiumAt(insuredPerson.components, asOf))} / Monat
      </Badge>
      {#if contract}
        <span class="text-muted-foreground">
          Versicherer:
          <a
            href={resolve('/contracts/[id]', { id: contract.id })}
            class="font-medium text-foreground hover:text-primary hover:underline"
          >
            {contract.insurer_name}
          </a>
        </span>
      {/if}
      {#if policyholder}
        <span class="text-muted-foreground">
          Versicherungsnehmer: <strong class="text-foreground">{policyholder.name}</strong>
        </span>
      {/if}
      {#if insuredPerson.start_date}
        <span class="text-muted-foreground">
          seit {formatDate(insuredPerson.start_date)}{insuredPerson.end_date
            ? ` bis ${formatDate(insuredPerson.end_date)}`
            : ''}
        </span>
      {/if}
    </div>

    {#if insuredPerson.notes}
      <p class="text-sm text-muted-foreground">{insuredPerson.notes}</p>
    {/if}

    <section class="space-y-2" aria-labelledby="components-heading">
      <h2
        id="components-heading"
        class="text-xs font-semibold uppercase tracking-widest text-muted-foreground"
      >
        Bausteine
      </h2>
      <TariffComponentList person={insuredPerson} {asOf} />
      <Button variant="ghost" class="-ml-3 h-11 px-3 text-primary" onclick={() => (adding = true)}>
        + Baustein
      </Button>
    </section>

    <!-- BRE tracker -->
    <section class="space-y-2">
      <h2 class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        BRE-Staffel
      </h2>
      <BRETracker {insuredPerson} />
    </section>

    <Separator />

    <!-- Selbstbehalt-Ausschöpfung & Einreich-Ampel für das laufende Leistungsjahr (issue #234) -->
    {#if currentRadar}
      <section class="space-y-2">
        <h2 class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Selbstbehalt-Ausschöpfung {currentRadar.year}
        </h2>
        <SelbstbehaltRadar radar={currentRadar} compact />
      </section>

      <Separator />
    {/if}

    <!-- Günstigerprüfung verdicts per service year -->
    {#if radars.length > 0}
      <section class="space-y-4">
        <h2 class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Günstigerprüfung je Leistungsjahr
        </h2>

        {#each radars as verdict (verdict.year)}
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-3">
              <h3 class="text-base font-semibold">{verdict.year}</h3>
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <span>Gesamt: {formatEur(verdict.R_Y)}</span>
                {#if verdict.alreadyBroken}
                  <Badge
                    variant="outline"
                    class="border-amber-500/60 text-amber-700 dark:text-amber-400"
                  >
                    Staffel gebrochen
                  </Badge>
                {/if}
              </div>
            </div>

            {#if verdict.gcp}
              <GCPCard result={verdict.gcp} />
            {:else}
              {@const contractId = insuredPerson.contract_id}
              <EmptyState
                bordered
                message="Keine BRE-Staffel konfiguriert — Günstigerprüfung nicht möglich."
              >
                {#snippet action()}
                  <a href={resolve('/contracts/[id]', { id: contractId })} class="ml-1 underline">
                    Im Vertrag konfigurieren.
                  </a>
                {/snippet}
              </EmptyState>
            {/if}
          </div>
        {/each}
      </section>

      <Separator />
    {/if}

    <!-- The same component as on /invoices, with the invoices of this person only. -->
    <section class="space-y-4">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <h2 class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Rechnungen
        </h2>
        <Button size="sm" href={resolve('/invoices/new')}>+ Neue Rechnung</Button>
      </div>

      <InvoiceList
        {invoices}
        insuredPersons={[insuredPerson]}
        newInvoiceHref={resolve('/invoices/new')}
        headingLevel={3}
      />
    </section>
  {/if}
</div>

{#if adding && insuredPerson}
  <TariffComponentDialog
    person={insuredPerson}
    component={null}
    onSaved={openComponent}
    onQueued={(message) => toast(message)}
    onClose={() => (adding = false)}
  />
{/if}

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One person of the household (docs/architecture.md §5.2): whether submitting pays off this
  year, and per contract what insures them, what it costs and the numbers the insurer asks
  for. The verdict per Leistungsjahr comes from the engine (§8.5).
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import { toast } from 'svelte-sonner';
  import {
    formatDate,
    formatEur,
    leistungsjahrOf,
    type InsuredPerson,
    type TariffComponent,
  } from '@selbstbehalt/shared';
  import { Button, buttonVariants } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import CopyRow from '#lib/components/CopyRow.svelte';
  import CoverageEditDialog from '#lib/components/CoverageEditDialog.svelte';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import OptionSelect from '#lib/components/OptionSelect.svelte';
  import PersonEditDialog from '#lib/components/PersonEditDialog.svelte';
  import TariffComponentDialog from '#lib/components/TariffComponentDialog.svelte';
  import TariffComponentList from '#lib/components/TariffComponentList.svelte';
  import YearCard from '#lib/components/YearCard.svelte';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { settings } from '#lib/stores/settings.js';
  import {
    coveragesOfYear,
    missingForRefund,
    monthlyPremiumOf,
    type Coverage,
  } from '#lib/utils/family.js';
  import { invoiceMatcher, invoiceYears, NO_FILTER } from '#lib/utils/invoice-groups.js';
  import { ladderSummary, refundStanding } from '#lib/utils/refund-ladder.js';
  import { awaitsSettlement, count, createRadarLookup } from '#lib/utils/today-tasks.js';
  import { readNumberParam, withParam } from '#lib/utils/url-state.js';
  import { yearStatus } from '#lib/utils/year-status.js';

  const family = getFamily();
  const personId = $derived(page.params.id as string);
  const person = $derived(family.members.find(({ id }) => id === personId));

  $effect(() => {
    if (person) setBreadcrumbEntity(person.id, person.name);
  });

  const summary = $derived.by(() => {
    if (!person) return '';
    const premium = monthlyPremiumOf(person.coverages, family.asOf);
    return [
      premium > 0 && `${formatEur(premium)} im Monat`,
      person.birthDate && `geboren ${formatDate(person.birthDate)}`,
    ]
      .filter(Boolean)
      .join(' · ');
  });

  // ---- The year ----
  const currentYear = $derived(leistungsjahrOf(family.asOf));
  const ownInvoices = $derived(
    (family.invoices ?? []).filter(
      invoiceMatcher({ ...NO_FILTER, personId }, family.insuredPersons ?? []),
    ),
  );
  /** Years with an invoice or a treatment, and the current one. Latest first. */
  const years = $derived(
    [
      ...new Set([
        currentYear,
        ...invoiceYears(ownInvoices),
        ...ownInvoices.flatMap(({ positions }) =>
          positions.map(({ treatment_date }) => leistungsjahrOf(treatment_date)),
        ),
      ]),
    ].toSorted((a, b) => b - a),
  );
  const year = $derived(readNumberParam(page.url, 'year', years) ?? currentYear);

  function selectYear(value: string) {
    const param = Number(value) === currentYear ? null : value;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- same-page query-string update
    void goto(withParam(page.url, 'year', param), { replaceState: true, reset: false });
  }

  const radarOf = $derived(
    createRadarLookup(family.insuredPersons ?? [], family.invoices ?? [], {
      discountRate: $settings.discountRate,
      claimFreeProbability: $settings.claimFreeProbability,
      asOf: family.asOf,
    }),
  );
  const yearCards = $derived.by(() => {
    const all = person?.coverages ?? [];
    return coveragesOfYear(all, year).map(({ insured, contract }) => {
      const radar = radarOf(insured.id, year)!;
      return {
        id: insured.id,
        insurer: all.length > 1 ? contract.insurer_name : null,
        radar,
        status: yearStatus(radar, {
          awaitingSettlement: awaitsSettlement(ownInvoices, insured.id, year),
          isOver: year < currentYear,
        }),
        missing: missingForRefund(insured),
        standing:
          year === currentYear ? refundStanding(insured, radar.alreadyBroken, family.asOf) : null,
      };
    });
  });

  /** As many as the linked list shows, which goes by the date of the invoice. */
  const invoiceCount = $derived(
    ownInvoices.filter(invoiceMatcher({ ...NO_FILTER, year }, [])).length,
  );
  const invoicesHref = $derived(
    `${resolve('/invoices')}?${new URLSearchParams({ person: personId, year: String(year) })}`,
  );

  // ---- Changing ----
  const insureHref = $derived(`${resolve('/family/new')}?person=${personId}`);
  let editingPerson = $state(false);
  let editingCover = $state.raw<Coverage | null>(null);
  let addingTo = $state.raw<InsuredPerson | null>(null);

  async function saved(message: string) {
    await family.load();
    toast.success(message);
  }

  /** A new component still lacks its benefits, which are entered on its own page. */
  async function openComponent({ id: componentId }: TariffComponent) {
    await family.load();
    await goto(
      resolve('/family/persons/[id]/components/[componentId]', { id: personId, componentId }),
    );
  }

  let confirmOpen = $state(false);
  /** What is to go: the cover on one contract, or the person when it is `null`. */
  let deletingCover = $state.raw<Coverage | null>(null);
  let deleting = $state(false);
  let deleteError = $state<string | null>(null);

  function askToDelete(cover: Coverage | null) {
    deletingCover = cover;
    confirmOpen = true;
  }

  async function remove() {
    deleting = true;
    deleteError = null;
    try {
      if (deletingCover) {
        await api.insured.remove(deletingCover.insured.id);
        confirmOpen = false;
        await saved('Aus dem Vertrag entfernt.');
      } else {
        await api.persons.remove(personId);
        confirmOpen = false;
        await goto(resolve('/family'), { replaceState: true });
        await family.load();
      }
    } catch (e) {
      deleteError = e instanceof Error ? e.message : 'Löschen fehlgeschlagen.';
    } finally {
      deleting = false;
    }
  }

  const rowClass =
    'flex min-h-13 items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset';
  const itemClass = 'min-h-11 px-3 text-base sm:min-h-9 sm:text-sm';
</script>

<svelte:head><title>{person?.name ?? 'Person'} · selbstbehalt</title></svelte:head>

{#snippet cover({ insured, contract, end, ended }: Coverage)}
  {@const missingStart = !insured.start_date}
  <section class="space-y-2" aria-labelledby={`cover-${insured.id}`}>
    <div class="flex items-center justify-between gap-3">
      <h2 id={`cover-${insured.id}`} class="min-w-0 text-base font-semibold break-words">
        {contract.insurer_name}
      </h2>
      <a
        href={resolve('/family/contracts/[id]', { id: contract.id })}
        class="flex min-h-11 shrink-0 items-center gap-1 font-medium text-primary no-underline hover:underline"
        aria-label={`Vertrag mit ${contract.insurer_name}`}
      >
        Vertrag <ChevronRightIcon class="size-4" aria-hidden="true" />
      </a>
    </div>
    {#if end}
      <p class="text-sm text-muted-foreground">
        {ended ? 'Beendet am' : 'Läuft bis'}
        {formatDate(end)}
      </p>
    {/if}
    <TariffComponentList person={insured} asOf={family.asOf}>
      <a
        href={resolve('/family/persons/[id]/bre/[insuredId]', {
          id: personId,
          insuredId: insured.id,
        })}
        class={rowClass}
      >
        <span class="flex-1 text-base font-semibold">Rückerstattung</span>
        <span class="text-right text-muted-foreground tabular-nums">
          {ladderSummary(insured.bre_structure)}
        </span>
        <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </a>
    </TariffComponentList>
    <Button
      variant="ghost"
      class="-ml-3 h-11 px-3 text-primary"
      onclick={() => (addingTo = insured)}
    >
      + Baustein
    </Button>

    <div class="flex items-center justify-between gap-3">
      <h3 class="text-base font-semibold">Für den Anruf bei der Kasse</h3>
      <Button
        variant="ghost"
        class="-mr-3 h-11 px-3 text-primary"
        aria-label={`Versicherung bei ${contract.insurer_name} ändern`}
        onclick={() => (editingCover = { insured, contract, end, ended })}
      >
        Ändern
      </Button>
    </div>
    <Card class="gap-0 py-0">
      <dl>
        {#if contract.contract_number}
          <CopyRow label="Vertragsnummer" value={contract.contract_number} />
        {/if}
        {#if insured.kvnr}
          <CopyRow label="Versichertennummer" value={insured.kvnr} />
        {/if}
        <div class="px-4 py-2">
          <dt class="text-sm text-muted-foreground">Versichert seit</dt>
          <dd class={cn('font-medium', missingStart && 'text-warning')}>
            {missingStart ? 'fehlt noch' : formatDate(insured.start_date)}
          </dd>
        </div>
      </dl>
    </Card>
    {#if insured.notes}
      <p class="text-sm break-words whitespace-pre-line text-muted-foreground">{insured.notes}</p>
    {/if}
  </section>
{/snippet}

<div class="@container min-w-0 space-y-6">
  {#if !person}
    <h1 class="text-2xl font-bold tracking-tight">Person</h1>
    <ErrorState message="Diese Person gibt es nicht mehr." onRetry={() => family.load()} />
  {:else}
    <div class="space-y-1">
      <div class="flex items-start gap-1">
        <h1 class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words">
          {person.name}
        </h1>
        <Button
          variant="ghost"
          class="size-11"
          aria-label="Person ändern"
          onclick={() => (editingPerson = true)}
        >
          <PencilIcon class="size-5" />
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            class={cn(buttonVariants({ variant: 'ghost' }), 'size-11')}
            aria-label="Weitere Aktionen"
          >
            <EllipsisIcon class="size-5" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="min-w-60">
            {#each person.coverages as coverage (coverage.insured.id)}
              <DropdownMenu.Item class={itemClass} onSelect={() => askToDelete(coverage)}>
                Aus Vertrag mit {coverage.contract.insurer_name} entfernen
              </DropdownMenu.Item>
            {/each}
            {#if person.coverages.length > 0}<DropdownMenu.Separator />{/if}
            <DropdownMenu.Item
              variant="destructive"
              class={itemClass}
              onSelect={() => askToDelete(null)}
            >
              Person löschen
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
      {#if summary}<p class="text-muted-foreground tabular-nums">{summary}</p>{/if}
    </div>

    {#if person.coverages.length === 0}
      <EmptyState message={`${person.name} ist noch nicht versichert.`}>
        {#snippet action()}
          <Button class="h-11 px-4" href={insureHref}>Versicherung eintragen</Button>
        {/snippet}
      </EmptyState>
    {:else}
      <div class="grid items-start gap-6 @xl:grid-cols-2">
        <section class="min-w-0 space-y-2" aria-labelledby="person-year">
          <div class="flex min-h-11 items-center justify-between gap-3">
            <h2 id="person-year" class="text-base font-semibold">
              {year === currentYear ? 'Dieses Jahr' : `Jahr ${year}`}
            </h2>
            {#if years.length > 1}
              <OptionSelect
                aria-label="Jahr"
                triggerClass="h-11! rounded-full px-4"
                value={String(year)}
                onValueChange={selectYear}
                items={years.map((y) => ({ value: String(y), label: String(y) }))}
              />
            {/if}
          </div>
          {#if family.invoices === null}
            <ErrorState
              variant="warning"
              message="Die Rechnungen konnten nicht geladen werden. Ob sich Einreichen lohnt, steht deshalb nicht hier."
              onRetry={() => family.load()}
            />
          {:else}
            {#each yearCards as { id, ...card } (id)}
              <YearCard {...card} discountRate={$settings.discountRate} />
            {/each}
            <Card class="gap-0 overflow-hidden py-0">
              {#if invoiceCount > 0}
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, plus the filter -->
                <a href={invoicesHref} class={rowClass}>
                  <span class="flex-1 text-base font-semibold">
                    {count(invoiceCount, 'Rechnung', 'Rechnungen')}
                  </span>
                  <ChevronRightIcon
                    class="size-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </a>
              {:else}
                <p class="px-4 py-3 text-muted-foreground">Keine Rechnungen</p>
              {/if}
            </Card>
          {/if}
        </section>

        <div class="min-w-0 space-y-8">
          {#each person.coverages as coverage (coverage.insured.id)}
            {@render cover(coverage)}
          {/each}
          <Button
            variant="outline"
            class="h-12 w-full text-base sm:h-11 sm:w-auto"
            href={insureHref}
          >
            Weitere Versicherung
          </Button>
        </div>
      </div>
    {/if}
  {/if}
</div>

{#if editingPerson && person}
  <PersonEditDialog
    {person}
    onSaved={() => void saved('Person geändert.')}
    onQueued={(message) => toast(message)}
    onClose={() => (editingPerson = false)}
  />
{/if}
{#if editingCover}
  <CoverageEditDialog
    insured={editingCover.insured}
    insurer={editingCover.contract.insurer_name}
    onSaved={() => void saved('Versicherung geändert.')}
    onQueued={(message) => toast(message)}
    onClose={() => (editingCover = null)}
  />
{/if}
{#if addingTo}
  <TariffComponentDialog
    person={addingTo}
    component={null}
    onSaved={(component) => void openComponent(component)}
    onQueued={(message) => toast(message)}
    onClose={() => (addingTo = null)}
  />
{/if}
<ConfirmDialog
  bind:open={confirmOpen}
  bind:error={deleteError}
  title={deletingCover ? 'Aus dem Vertrag entfernen?' : 'Person löschen?'}
  description={deletingCover
    ? `Bausteine, Rückerstattung und alle Rechnungen bei ${deletingCover.contract.insurer_name} werden gelöscht. ${person?.name ?? 'Die Person'} bleibt in der Familie.`
    : `${person?.name ?? 'Die Person'} wird mit allen Versicherungen und Rechnungen gelöscht. Das gilt auch für Verträge, die auf diesen Namen laufen, mit allen darin Versicherten.`}
  confirmLabel={deletingCover ? 'Ja, entfernen' : 'Ja, löschen'}
  busyLabel={deletingCover ? 'Wird entfernt …' : 'Wird gelöscht …'}
  busy={deleting}
  onConfirm={remove}
/>

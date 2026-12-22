<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Shared invoice list (docs/architecture.md §5.2) for `/invoices` and the versicherte-Person
  page: one section per state of affairs, one link per invoice. The rules live in
  `#lib/utils/invoice-groups.ts`. The component only shows: whoever embeds it owns the
  filter and says which part of the invoices to list.
-->
<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { resolve } from '$app/paths';
  import {
    formatDate,
    formatEur,
    type InsuredPerson,
    type InvoiceWithPositions,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import { resolvePaymentReminderLeadDays, settings } from '#lib/stores/settings.js';
  import {
    groupInvoices,
    INVOICE_GROUP_LABELS,
    invoiceMatcher,
    isFiltered,
    listPersons,
    NO_FILTER,
    type InvoiceFilter,
    type InvoiceGroupKey,
  } from '#lib/utils/invoice-groups.js';
  import { createRadarLookup } from '#lib/utils/today-tasks.js';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import { REASON_CLASS } from './today-reason.js';

  /** A section longer than this starts folded, so the ones below stay in reach. */
  const FOLD_AFTER = 10;

  let {
    invoices,
    insuredPersons,
    filter = NO_FILTER,
    newInvoiceHref,
    headingLevel = 2,
  }: {
    /** All invoices of the given persons — the filter narrows what is shown, not this. */
    invoices: InvoiceWithPositions[];
    insuredPersons: InsuredPerson[];
    filter?: InvoiceFilter;
    /** Target of the button in the empty state. */
    newInvoiceHref: string;
    /** Level of the section headings, one below the heading the list stands under. */
    headingLevel?: 2 | 3;
  } = $props();

  const uid = $props.id();
  const unfolded = new SvelteSet<InvoiceGroupKey>();

  const groups = $derived(
    groupInvoices(
      invoices,
      {
        leadDays: resolvePaymentReminderLeadDays($settings),
        termDays: $settings.defaultPaymentTermDays,
      },
      createRadarLookup(insuredPersons, invoices, {
        discountRate: $settings.discountRate,
        claimFreeProbability: $settings.claimFreeProbability,
      }),
      invoiceMatcher(filter, insuredPersons),
    ),
  );
  const count = $derived(groups.reduce((n, group) => n + group.entries.length, 0));
  const filtered = $derived(isFiltered(filter));

  // Whose invoice it is only matters in a household with more than one insured person.
  const persons = $derived(listPersons(insuredPersons));
  const personByInsured = $derived(
    new Map(insuredPersons.map((ip) => [ip.id, persons.find((p) => p.id === ip.person_id)])),
  );

  const invoiceCount = (n: number) => `${n} ${n === 1 ? 'Rechnung' : 'Rechnungen'}`;

  const rowClass =
    'flex items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset';
</script>

{#if invoices.length === 0}
  <EmptyState compact message="Noch keine Rechnungen vorhanden.">
    {#snippet action()}
      <Button href={newInvoiceHref}>Erste Rechnung erfassen</Button>
    {/snippet}
  </EmptyState>
{:else}
  <p class="sr-only" role="status">{invoiceCount(count)}</p>
  {#if groups.length === 0}
    <EmptyState compact message="Keine Rechnungen entsprechen dem Filter." />
  {/if}
  <div class="space-y-6">
    {#each groups as { key, entries, total } (key)}
      <!-- A filter is a search for something: folding would hide the result again. -->
      {@const shown = filtered || unfolded.has(key) ? entries : entries.slice(0, FOLD_AFTER)}
      <section class="space-y-2" aria-labelledby={`${uid}-${key}`}>
        <div class="flex items-baseline justify-between gap-3">
          <svelte:element
            this={`h${headingLevel}`}
            id={`${uid}-${key}`}
            class="text-base font-semibold"
          >
            {INVOICE_GROUP_LABELS[key]}
          </svelte:element>
          <p class="text-sm text-muted-foreground tabular-nums">
            <span aria-hidden="true">{entries.length}</span>
            <span class="sr-only">{invoiceCount(entries.length)}</span>
            · {formatEur(total)}
          </p>
        </div>
        <Card class="gap-0 py-0">
          <ul>
            {#each shown as { invoice, note } (invoice.id)}
              {@const person = personByInsured.get(invoice.insured_person_id)}
              <li class="border-b border-border last:border-b-0">
                <a href={resolve('/invoices/[id]', { id: invoice.id })} class={rowClass}>
                  {#if persons.length > 1 && person}
                    <span
                      class="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold sm:hidden"
                      aria-hidden="true"
                    >
                      {person.initials}
                    </span>
                    <span
                      class="sr-only text-sm text-muted-foreground sm:not-sr-only sm:w-28 sm:shrink-0 sm:truncate"
                    >
                      {person.shortName}
                    </span>
                  {/if}
                  <span class="min-w-0 flex-1 space-y-0.5">
                    <span class="line-clamp-2 text-base font-semibold break-words">
                      {invoice.provider_name}
                    </span>
                    {#if note}
                      <span class={cn('block text-sm', REASON_CLASS[note.tone])}>{note.text}</span>
                    {/if}
                  </span>
                  <span class="shrink-0 space-y-0.5 text-right tabular-nums">
                    <span class="block text-base font-semibold">
                      {formatEur(invoice.total_amount)}
                    </span>
                    <span class="block text-sm text-muted-foreground">
                      {formatDate(invoice.invoice_date)}
                    </span>
                  </span>
                </a>
              </li>
            {/each}
          </ul>
          {#if shown.length < entries.length}
            <Button variant="ghost" class="h-11 w-full" onclick={() => unfolded.add(key)}>
              {entries.length - shown.length} weitere anzeigen
            </Button>
          {/if}
        </Card>
      </section>
    {/each}
  </div>
{/if}

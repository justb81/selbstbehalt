<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The append-only status history of one invoice (docs/architecture.md §5.2): every event of
  all four tracks, newest first. Loaded when it is opened, and again after every change
  while it stays open.
-->
<script lang="ts">
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import {
    STATUS_TRACK_LABELS,
    formatDate,
    formatDateTime,
    type Invoice,
    type InvoiceStatusEvent,
  } from '@selbstbehalt/shared';
  import { Card } from '@selbstbehalt/ui/card';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '@selbstbehalt/ui/collapsible';
  import { api } from '#lib/api/index.js';
  import { foldTriggerClass } from '#lib/utils/variant-classes.js';
  import ErrorState from './ErrorState.svelte';
  import InvoiceBadge from './InvoiceBadge.svelte';

  let { invoice }: { invoice: Invoice } = $props();

  let open = $state(false);
  let events = $state<InvoiceStatusEvent[] | null>(null);
  let failed = $state(false);

  async function load(invoiceId: string) {
    failed = false;
    try {
      events = await api.invoices.events(invoiceId);
    } catch {
      failed = true;
    }
  }

  // Depends on the invoice object, which the page replaces after every change.
  $effect(() => {
    if (open) void load(invoice.id);
  });

  /** A payment event carries the day the user entered, every other one its own moment. */
  const when = ({ track, changed_at }: InvoiceStatusEvent) =>
    track === 'payment' ? formatDate(changed_at) : formatDateTime(changed_at);
</script>

<Card class="gap-0 py-0">
  <Collapsible bind:open>
    <CollapsibleTrigger class={foldTriggerClass}>
      Verlauf
      <ChevronDownIcon class="size-5 transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div class="border-t border-border px-4 py-3">
        {#if failed}
          <ErrorState
            message="Der Verlauf konnte nicht geladen werden."
            onRetry={() => load(invoice.id)}
          />
        {:else if events === null}
          <p class="text-sm text-muted-foreground" role="status">Verlauf wird geladen …</p>
        {:else}
          <ol class="space-y-3">
            {#each events as event (event.id)}
              <li class="space-y-0.5">
                <p class="flex flex-wrap items-center gap-2">
                  <span class="text-muted-foreground">{STATUS_TRACK_LABELS[event.track]}</span>
                  <InvoiceBadge status={event.status} />
                </p>
                <p class="text-sm text-muted-foreground tabular-nums">
                  {when(event)}
                </p>
                {#if event.note}<p class="text-sm break-words">{event.note}</p>{/if}
              </li>
            {/each}
          </ol>
        {/if}
      </div>
    </CollapsibleContent>
  </Collapsible>
</Card>

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  What to submit next, once one invoice of a Leistungsjahr is at the insurer
  (docs/architecture.md §5.2): the verdict „lohnt sich" counted these invoices in, so it
  only holds if they follow.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import {
    formatDate,
    formatEur,
    roundCents,
    type InvoiceWithPositions,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import TodayRow from './TodayRow.svelte';

  /** A list longer than this starts folded. */
  const FOLD_AFTER = 5;

  let { invoices, year }: { invoices: InvoiceWithPositions[]; year: number } = $props();

  let allShown = $state(false);
  const shown = $derived(allShown ? invoices : invoices.slice(0, FOLD_AFTER));
  const total = $derived(
    roundCents(invoices.reduce((sum, invoice) => sum + (invoice.eligible_amount ?? 0), 0)),
  );
</script>

<section class="space-y-2" aria-labelledby="follow-ups">
  <h2 id="follow-ups" class="text-base font-semibold">
    {invoices.length === 1
      ? 'Diese jetzt nachreichen'
      : `Diese ${invoices.length} jetzt nachreichen`}
  </h2>
  <p class="text-sm text-muted-foreground">
    Auch sie zählen für {year}, zusammen sind
    <span class="tabular-nums">{formatEur(total)}</span> erstattungsfähig.
  </p>
  <Card class="gap-0 py-0">
    <ul>
      {#each shown as invoice (invoice.id)}
        <TodayRow
          {invoice}
          href={resolve('/invoices/[id]', { id: invoice.id })}
          reasons={[{ text: formatDate(invoice.invoice_date), tone: 'muted' }]}
        >
          {#snippet action()}
            <Button
              variant="outline"
              class="h-11 px-4"
              href={resolve('/invoices/[id]/submit', { id: invoice.id })}
              aria-label={`Einreichen: ${invoice.provider_name}`}
            >
              Einreichen
            </Button>
          {/snippet}
        </TodayRow>
      {/each}
    </ul>
    {#if shown.length < invoices.length}
      <Button variant="ghost" class="h-11 w-full" onclick={() => (allShown = true)}>
        {invoices.length - shown.length} weitere anzeigen
      </Button>
    {/if}
  </Card>
</section>

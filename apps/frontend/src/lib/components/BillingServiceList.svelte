<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The billing services below the practices in „Nach Praxis" (docs/architecture.md §5.2), as
  far as the filter lets an invoice of theirs through. Without one there is no section.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import type { BillingService, InsuredPerson, InvoiceWithPositions } from '@selbstbehalt/shared';
  import { Card } from '@selbstbehalt/ui/card';
  import { groupByBillingService } from '#lib/utils/billing-service-groups.js';
  import { invoiceMatcher, isFiltered, type InvoiceFilter } from '#lib/utils/invoice-groups.js';

  let {
    billingServices,
    invoices,
    insuredPersons,
    filter,
  }: {
    billingServices: BillingService[];
    invoices: InvoiceWithPositions[];
    insuredPersons: InsuredPerson[];
    filter: InvoiceFilter;
  } = $props();

  const groups = $derived(
    groupByBillingService(billingServices, invoices, {
      matches: invoiceMatcher(filter, insuredPersons),
      includeUnused: !isFiltered(filter),
    }),
  );
</script>

{#if groups.length > 0}
  <section class="space-y-2" aria-labelledby="billing-services-heading">
    <h2 id="billing-services-heading" class="text-base font-semibold">Abrechnungsstellen</h2>
    <Card class="gap-0 py-0">
      <ul>
        {#each groups as { service, practices } (service.id)}
          <li class="border-b border-border last:border-b-0">
            <a
              href={resolve('/billing-services/[id]', { id: service.id })}
              class="flex min-h-14 items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            >
              <span class="line-clamp-2 min-w-0 flex-1 text-base font-semibold break-words">
                {service.name}
              </span>
              <span class="shrink-0 text-sm text-muted-foreground">
                {#if practices === 0}
                  keine Rechnungen
                {:else}
                  {practices} {practices === 1 ? 'Praxis' : 'Praxen'}
                {/if}
              </span>
              <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </a>
          </li>
        {/each}
      </ul>
    </Card>
  </section>
{/if}

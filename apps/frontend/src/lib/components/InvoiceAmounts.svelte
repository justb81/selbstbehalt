<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  What the insurer's side of one invoice amounts to (docs/architecture.md §5.2): before
  the statement the reimbursable part and why it is not more, afterwards what stays with
  the user. Renders nothing while the reimbursable amount is unknown.

  `invoice.eligible_amount` is the stored sum the statistics read; it carries no reason.
  Running the Erstattungs-Engine again over the stored positions recovers the reason per
  Leistungsbereich (§8.4) without a second set of rules.
-->
<script lang="ts">
  import {
    BENEFIT_CATEGORY_LABELS,
    formatEur,
    type InsuredPerson,
    type InvoiceWithPositions,
  } from '@selbstbehalt/shared';
  import { Card, CardContent } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import { resolveInvoiceBenefitCategories } from '#lib/utils/benefit-category.js';
  import { computeErstattung } from '#lib/utils/erstattungs-engine.js';
  import { aggregatePriorClaims } from '#lib/utils/prior-claims.js';
  import { settlementAmounts } from '#lib/utils/self-paid.js';

  let {
    invoice,
    insuredPerson,
    birthDate,
    history,
  }: {
    invoice: InvoiceWithPositions;
    insuredPerson: InsuredPerson | null;
    birthDate: string | null;
    /** All invoices of the person; `null` = unknown, then nothing is recomputed. */
    history: InvoiceWithPositions[] | null;
  } = $props();

  const settled = $derived(settlementAmounts(invoice));

  const erstattung = $derived.by(() => {
    if (settled || !history || !insuredPerson?.included_benefits || !insuredPerson.start_date) {
      return null;
    }
    const categories = resolveInvoiceBenefitCategories(invoice.positions, invoice.provider_type);
    return computeErstattung({
      positions: invoice.positions.map((position, i) => ({
        category: categories[i]!,
        chargedAmount: position.charged_amount,
        treatmentDate: position.treatment_date || invoice.invoice_date,
      })),
      benefits: insuredPerson.included_benefits,
      invoiceDate: invoice.invoice_date,
      coverageStart: insuredPerson.start_date,
      // Caps that span invoices (jahr/lebenslang limits, Zahnstaffel) are shared with
      // the person's other invoices; this one must not be measured on its own (#370).
      priorClaims: aggregatePriorClaims({
        invoices: history,
        excludeInvoiceId: invoice.id,
        coverageStart: insuredPerson.start_date,
      }),
      birthDate,
    });
  });

  /** Benefit areas on this invoice the tariff reimburses nothing for. */
  const excluded = $derived(
    (erstattung?.byCategory ?? []).filter((c) => c.eligibleAmount === 0 && c.chargedAmount > 0),
  );

  /**
   * The tariff yields another amount today than when the invoice was saved. Statistics
   * use the stored value, so say so; saving the invoice again brings it up to date.
   */
  const currentAmount = $derived(
    erstattung && erstattung.eligibleAmount !== invoice.eligible_amount
      ? erstattung.eligibleAmount
      : null,
  );
</script>

{#snippet line(label: string, amount: number, total = false)}
  <div
    class={cn(
      'flex items-baseline justify-between gap-3 py-1.5',
      total &&
        'border-t border-border pt-2.5 text-base font-semibold first:border-t-0 first:pt-1.5',
    )}
  >
    <dt class={total ? undefined : 'text-muted-foreground'}>{label}</dt>
    <dd class="tabular-nums">{formatEur(amount)}</dd>
  </div>
{/snippet}

{#if settled}
  <Card class="py-2">
    <CardContent>
      <dl>
        {#if settled.creditedToDeductible > 0}
          {@render line('Vom Selbstbehalt abgezogen', settled.creditedToDeductible)}
        {/if}
        {#if settled.notRecognised > 0}
          {@render line('Nicht anerkannt', settled.notRecognised)}
        {/if}
        {@render line('Selbst getragen', settled.selfPaid, true)}
      </dl>
    </CardContent>
  </Card>
{:else if invoice.eligible_amount != null}
  <Card class="py-2">
    <CardContent class="space-y-1">
      <dl>{@render line('Davon erstattungsfähig', invoice.eligible_amount, true)}</dl>
      {#each excluded as c (c.category)}
        <p class="text-sm text-muted-foreground">
          {BENEFIT_CATEGORY_LABELS[c.category]}: {formatEur(c.chargedAmount)}, {c.note ??
            'nicht erstattungsfähig'}
        </p>
      {/each}
      {#if currentAmount !== null}
        <p class="text-sm text-warning">
          Nach dem aktuellen Tarif wären es {formatEur(currentAmount)}. Die Rechnung erneut
          speichern, um den Wert zu aktualisieren.
        </p>
      {/if}
    </CardContent>
  </Card>
{/if}

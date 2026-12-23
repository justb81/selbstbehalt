<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Klärung mit der Praxis (docs/architecture.md §5.2, §6.2, ADR-0021), shown inside the
  step list: what is flagged on the invoice, the question to the practice, and its answer.
  Informative: it locks neither payment nor submission.

  A corrected invoice replaces the content of this one (edit page with `?replace=1`)
  instead of becoming a second record, so nothing is counted twice.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import {
    isInvoiceLocked,
    formatDate,
    formatEur,
    type ClarificationStatus,
    type InsuredPerson,
    type InvoiceWithPositions,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { resolvePaymentReminderLeadDays, settings } from '#lib/stores/settings.js';
  import { clarificationFindings, zifferLabel } from '#lib/utils/clarification.js';
  import { upcomingReminderDate } from '#lib/utils/payment-reminders.js';
  import InvoiceInquiryForm from './InvoiceInquiryForm.svelte';

  let {
    invoice,
    insuredPerson,
    busy,
    view = $bindable(null),
    form = $bindable(null),
    onChange,
    onProviderChanged,
  }: {
    invoice: InvoiceWithPositions;
    /** The treated person — names patient and sender in the question to the practice. */
    insuredPerson: InsuredPerson | null;
    busy: boolean;
    /** Which form is open: the question to the practice, or its answer. */
    view?: 'text' | 'answer' | null;
    /** The open form, to move focus into it. */
    form?: HTMLDivElement | null;
    onChange: (to: ClarificationStatus, note?: string) => void;
    /** The practice was changed from here; the invoice carries its name. */
    onProviderChanged: () => Promise<void>;
  } = $props();

  const status = $derived(invoice.status);
  const findings = $derived(clarificationFindings(invoice.positions));
  const isEditable = $derived(!isInvoiceLocked(status));
  const reminderDate = $derived(
    upcomingReminderDate(invoice, {
      leadDays: resolvePaymentReminderLeadDays($settings),
      termDays: $settings.defaultPaymentTermDays,
    }),
  );
  const editHref = $derived(resolve('/invoices/[id]/edit', { id: invoice.id }));
  const linkClass = 'text-primary underline underline-offset-2';
  const answerClass = 'h-auto w-full flex-col items-start gap-0.5 py-2 text-left whitespace-normal';
</script>

{#snippet answer(title: string, description: string)}
  <span class="text-base">{title}</span>
  <span class="text-sm font-normal text-muted-foreground">{description}</span>
{/snippet}

<div class="space-y-3 sm:pl-9">
  {#if findings.length > 0 && status.clarification !== 'geklärt'}
    <ul class="mt-3 space-y-2">
      {#each findings as finding (finding.reason)}
        <li class="flex items-start justify-between gap-3">
          <span class="min-w-0">
            <span class="block font-medium">{zifferLabel(finding.ziffern) || 'Position'}</span>
            <span class="block text-sm text-muted-foreground">{finding.reason}</span>
          </span>
          <span class="shrink-0 tabular-nums">{formatEur(finding.amount)}</span>
        </li>
      {/each}
    </ul>
  {/if}

  {#if status.clarification === 'keine_rückfrage' && isEditable && view === null}
    <p class="text-sm text-muted-foreground">
      Steht auf dem Papier etwas anderes?
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved above -->
      <a href={editHref} class={linkClass}>Rechnung bearbeiten</a>
    </p>
  {:else if status.clarification === 'in_klärung' && reminderDate}
    <p class="text-sm text-muted-foreground">
      Kommt keine Antwort, erinnert dich die App ab {formatDate(reminderDate)} an die Zahlung.
    </p>
  {/if}

  {#if view === 'text'}
    <div bind:this={form} tabindex="-1" class="outline-none">
      <InvoiceInquiryForm
        {invoice}
        {insuredPerson}
        {findings}
        {busy}
        onAsked={status.clarification === 'in_klärung' ? undefined : () => onChange('in_klärung')}
        {onProviderChanged}
        onClose={() => (view = null)}
      />
    </div>
  {:else if view === 'answer'}
    <div
      bind:this={form}
      tabindex="-1"
      class="space-y-2 border-t border-border pt-3 outline-none"
      role="group"
      aria-labelledby="answer-title"
    >
      <p id="answer-title" class="text-base font-semibold">Was sagt die Praxis?</p>
      {#if isEditable}
        <Button variant="outline" class={answerClass} href={`${editHref}?replace=1`}>
          {@render answer('Neue Rechnung ist da', 'Gleich aufnehmen, sie ersetzt diese.')}
        </Button>
      {:else}
        <p class="text-sm text-muted-foreground">
          Um eine neue Rechnung aufzunehmen, nimm zuerst Zahlung und Einreichung zurück.
        </p>
      {/if}
      <Button
        variant="outline"
        class={answerClass}
        onclick={() => onChange('geklärt', 'Rechnung stimmt laut Praxis')}
        disabled={busy}
      >
        {@render answer('Die Rechnung stimmt so', 'Begründung oder Erklärung liegt vor.')}
      </Button>
      <Button
        variant="outline"
        class={answerClass}
        onclick={() => onChange('strittig', 'Praxis ändert nichts')}
        disabled={busy}
      >
        {@render answer('Praxis ändert nichts', 'Die Auffälligkeit bleibt vermerkt.')}
      </Button>
      <Button variant="ghost" class="h-11" onclick={() => (view = null)} disabled={busy}>
        Abbrechen
      </Button>
    </div>
  {:else if status.clarification === 'in_klärung' && findings.length > 0}
    <Button
      variant="ghost"
      class="-ml-3 h-11 px-3 text-primary"
      onclick={() => (view = 'text')}
      disabled={busy}
    >
      Text ansehen
    </Button>
  {/if}
</div>

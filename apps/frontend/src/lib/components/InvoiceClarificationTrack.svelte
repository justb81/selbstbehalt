<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Clarification track of the invoice lifecycle (docs/architecture.md §5.2, §6.2,
  ADR-0021): what is flagged on the invoice, the question to the practice, and its
  answer. Informative — it locks neither payment nor submission; the sibling tracks
  only step back visually while something is open.

  A corrected invoice replaces the content of this one (edit page with `?replace=1`)
  instead of becoming a second record, so nothing is counted twice.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import {
    formatDate,
    formatEur,
    type ClarificationStatus,
    type InsuredPerson,
    type InvoiceWithPositions,
  } from '@selbstbehalt/shared';
  import { zifferLabel, type ClarificationFinding } from '#lib/utils/clarification.js';
  import { upcomingReminderDate } from '#lib/utils/payment-reminders.js';
  import { resolvePaymentReminderLeadDays, settings } from '#lib/stores/settings.js';
  import InvoiceBadge from './InvoiceBadge.svelte';
  import InvoiceInquiryForm from './InvoiceInquiryForm.svelte';
  import { Button } from '@selbstbehalt/ui/button';

  let {
    invoice,
    insuredPerson,
    findings,
    busy,
    onChange,
  }: {
    invoice: InvoiceWithPositions;
    insuredPerson: InsuredPerson | null;
    findings: ClarificationFinding[];
    busy: boolean;
    onChange: (to: ClarificationStatus, note?: string) => void;
  } = $props();

  const status = $derived(invoice.status);
  const isEditable = $derived(
    status.payment === 'offen' && status.submission === 'nicht_eingereicht',
  );
  const reminderDate = $derived(
    upcomingReminderDate(invoice, {
      leadDays: resolvePaymentReminderLeadDays($settings),
      termDays: $settings.defaultPaymentTermDays,
    }),
  );
  const editHref = $derived(resolve('/invoices/[id]/edit', { id: invoice.id }));
  const linkClass = 'text-primary underline underline-offset-2';

  let view = $state<'text' | 'answer' | null>(null);

  /** A recorded step closes whatever form led to it. */
  $effect(() => {
    void status.clarification;
    view = null;
  });

  const answerClass = 'h-auto w-full flex-col items-start gap-0.5 py-2 text-left whitespace-normal';
</script>

{#snippet answer(title: string, description: string)}
  <span>{title}</span>
  <span class="text-xs font-normal text-muted-foreground">{description}</span>
{/snippet}

<div class="rounded-md border border-border p-3 space-y-3">
  <div class="flex flex-wrap items-center gap-2">
    <span class="text-sm font-medium">Klärung mit der Praxis</span>
    {#if status.clarification !== 'keine_rückfrage'}
      <InvoiceBadge status={status.clarification} />
    {/if}
    {#if status.asked_on}
      <span class="text-xs text-muted-foreground">gefragt am {formatDate(status.asked_on)}</span>
    {/if}
  </div>

  {#if findings.length > 0 && status.clarification !== 'geklärt'}
    <ul class="space-y-2">
      {#each findings as finding (finding.reason)}
        <li class="flex items-start justify-between gap-3 text-sm">
          <span class="min-w-0">
            <span class="block font-medium">{zifferLabel(finding.ziffern) || 'Position'}</span>
            <span class="block text-xs text-muted-foreground">{finding.reason}</span>
          </span>
          <span class="shrink-0 tabular-nums">{formatEur(finding.amount)}</span>
        </li>
      {/each}
    </ul>
  {/if}

  {#if status.clarification === 'keine_rückfrage' && isEditable && view === null}
    <p class="text-xs text-muted-foreground">
      Steht auf dem Papier etwas anderes?
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved above -->
      <a href={editHref} class={linkClass}>Rechnung bearbeiten</a>
    </p>
  {:else if status.clarification === 'in_klärung' && reminderDate}
    <p class="text-xs text-muted-foreground">
      Kommt keine Antwort, erinnert dich die App ab {formatDate(reminderDate)} an die Zahlung.
    </p>
  {:else if status.clarification === 'strittig'}
    <p class="text-xs text-muted-foreground">
      Die Praxis ändert nichts. Die Auffälligkeit bleibt vermerkt.
    </p>
  {/if}

  {#if view === 'text'}
    <InvoiceInquiryForm
      {invoice}
      {insuredPerson}
      {findings}
      {busy}
      onAsked={status.clarification === 'in_klärung' ? undefined : () => onChange('in_klärung')}
      onClose={() => (view = null)}
    />
  {:else if view === 'answer'}
    <div class="space-y-2 border-t border-border pt-3">
      <p class="text-sm font-medium">Was sagt die Praxis?</p>
      {#if isEditable}
        <Button variant="outline" class={answerClass} href={`${editHref}?replace=1`}>
          {@render answer('Neue Rechnung ist da', 'Gleich aufnehmen, sie ersetzt diese.')}
        </Button>
      {:else}
        <p class="text-xs text-muted-foreground">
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
      <Button variant="ghost" onclick={() => (view = null)} disabled={busy}>Abbrechen</Button>
    </div>
  {:else if status.clarification === 'in_klärung'}
    <div class="flex flex-wrap gap-2">
      <Button size="sm" onclick={() => (view = 'answer')} disabled={busy}>Antwort eintragen</Button>
      {#if findings.length > 0}
        <Button variant="outline" size="sm" onclick={() => (view = 'text')} disabled={busy}>
          Text ansehen
        </Button>
      {/if}
      <Button
        variant="outline"
        size="sm"
        onclick={() => onChange('keine_rückfrage')}
        disabled={busy}
      >
        Rückfrage zurücknehmen
      </Button>
    </div>
  {:else if findings.length > 0}
    <Button
      variant={status.clarification === 'keine_rückfrage' && isEditable ? 'default' : 'outline'}
      size="sm"
      onclick={() => (view = 'text')}
      disabled={busy}
    >
      {status.clarification === 'keine_rückfrage' ? 'Praxis fragen' : 'Erneut nachfragen'}
    </Button>
  {/if}
</div>

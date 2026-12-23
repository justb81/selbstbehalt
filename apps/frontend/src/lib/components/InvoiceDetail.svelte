<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One invoice (docs/architecture.md §5.2): who and how much, where it stands, and one main
  button for the next step. Steps that are possible but not next have a small button in
  the list; taking steps back and deleting sit in the ⋯ menu.

  The component changes the invoice, the page loads it: after every change `onChanged`
  brings in a fresh context.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import { toast } from 'svelte-sonner';
  import {
    formatDate,
    formatEur,
    insuredPersonLabel,
    type ClarificationStatus,
    type Invoice,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { api } from '#lib/api/index.js';
  import type { InvoiceContext } from '#lib/api/invoice-context.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { resolvePaymentReminderLeadDays, settings } from '#lib/stores/settings.js';
  import { describeInvoiceLock, type TakeBackStep } from '#lib/utils/invoice-lock.js';
  import { buildInvoiceSteps, type InvoiceAction } from '#lib/utils/invoice-steps.js';
  import { submittableSiblings } from '#lib/utils/submission-verdict.js';
  import {
    awaitsSettlement,
    createRadarLookup,
    isWorthSubmitting,
    leadsToSubmission,
    radarForInvoice,
    referenceLeistungsjahr,
  } from '#lib/utils/today-tasks.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';
  import InvoiceAmounts from './InvoiceAmounts.svelte';
  import InvoiceClarification from './InvoiceClarification.svelte';
  import InvoiceFollowUps from './InvoiceFollowUps.svelte';
  import InvoiceHistory from './InvoiceHistory.svelte';
  import InvoiceMenu from './InvoiceMenu.svelte';
  import InvoicePositions from './InvoicePositions.svelte';
  import InvoiceSteps from './InvoiceSteps.svelte';
  import InvoiceTextDialog from './InvoiceTextDialog.svelte';
  import PaymentDialog from './PaymentDialog.svelte';

  let {
    context,
    onChanged,
    onDeleted,
  }: {
    context: InvoiceContext;
    /** Reload the context without taking the page away. */
    onChanged: () => Promise<void>;
    onDeleted: () => void | Promise<void>;
  } = $props();

  const invoice = $derived(context.invoice);
  const insuredPerson = $derived(context.insuredPerson);
  const lock = $derived(describeInvoiceLock(invoice.status));

  // ---- Where it stands ----
  const year = $derived(referenceLeistungsjahr(invoice.positions, invoice.invoice_date));
  // Without the other invoices the year's sum would be too low, so there is no radar at all.
  const radarOf = $derived(
    createRadarLookup(
      insuredPerson && context.history ? [insuredPerson] : [],
      context.history ?? [],
      {
        discountRate: $settings.discountRate,
        claimFreeProbability: $settings.claimFreeProbability,
      },
    ),
  );
  const { steps, primary } = $derived(
    buildInvoiceSteps({
      invoice,
      submission: context.submission,
      dueOptions: {
        leadDays: resolvePaymentReminderLeadDays($settings),
        termDays: $settings.defaultPaymentTermDays,
      },
      radarOf,
      awaitingOther: awaitsSettlement(
        (context.history ?? []).filter((other) => other.id !== invoice.id),
        invoice.insured_person_id,
        year,
      ),
    }),
  );
  /** Counted into the verdict when this one was submitted, but still at home. */
  const followUps = $derived(
    invoice.status.submission !== 'nicht_eingereicht' &&
      isWorthSubmitting(radarForInvoice(invoice, radarOf))
      ? submittableSiblings(invoice, context.history ?? [])
      : [],
  );

  // ---- Actions ----
  let heading = $state<HTMLHeadingElement | null>(null);
  let clarificationForm = $state<HTMLDivElement | null>(null);
  let clarificationView = $state<'text' | 'answer' | null>(null);
  let menu = $state<InvoiceMenu | null>(null);
  let paying = $state(false);
  let editingTexts = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let announcement = $state('');

  const submitHref = $derived(resolve('/invoices/[id]/submit', { id: invoice.id }));

  function hrefOf(action: InvoiceAction): string | undefined {
    if (action === 'einreichen') return submitHref;
    if (action === 'abrechnen') return resolve('/invoices/[id]/refund', { id: invoice.id });
    return undefined;
  }

  async function changed(done: string) {
    clarificationView = null;
    await onChanged();
    announcement = done;
    await tick();
    // The button that was pressed may be gone or mean something else by now.
    heading?.focus({ preventScroll: true });
  }

  async function run(change: () => Promise<unknown>, done: string) {
    busy = true;
    error = null;
    announcement = '';
    try {
      await change();
      await changed(done);
    } catch (e) {
      if (e instanceof OfflineQueuedError) toast(e.message);
      else error = e instanceof Error ? e.message : 'Die Änderung konnte nicht gespeichert werden.';
    } finally {
      busy = false;
    }
  }

  const CLARIFICATION_DONE: Record<ClarificationStatus, string> = {
    keine_rückfrage: 'Rückfrage zurückgenommen.',
    in_klärung: 'Rückfrage eingetragen.',
    geklärt: 'Antwort eingetragen.',
    strittig: 'Antwort eingetragen.',
  };
  const changeClarification = (status: ClarificationStatus, note?: string) =>
    run(
      () => api.invoices.changeClarification(invoice.id, { status, note }),
      CLARIFICATION_DONE[status],
    );

  async function openClarification(view: 'text' | 'answer') {
    clarificationView = view;
    await tick();
    clarificationForm?.focus({ preventScroll: true });
    clarificationForm?.scrollIntoView({ block: 'nearest' });
  }

  function act(action: InvoiceAction) {
    switch (action) {
      case 'pruefen':
        return run(
          () => api.invoices.changeReview(invoice.id, { status: 'geprüft' }),
          'Als geprüft gespeichert.',
        );
      case 'fragen':
        return openClarification('text');
      case 'antwort':
        return openClarification('answer');
      case 'bezahlen':
        error = null;
        paying = true;
        return;
    }
  }

  async function paid(_updated: Invoice, thenSubmit: boolean) {
    if (thenSubmit) await goto(submitHref);
    else await changed('Als bezahlt gespeichert.');
  }

  function takeBack(step: TakeBackStep) {
    editingTexts = false;
    menu?.takeBack(step);
  }

  const textLinkClass = 'text-foreground underline underline-offset-2 hover:text-primary';
</script>

<div class="space-y-5">
  <div class="space-y-3">
    <div class="flex items-start gap-1">
      <h1
        bind:this={heading}
        tabindex="-1"
        class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words outline-none"
      >
        {invoice.provider_name}
      </h1>
      <!-- Never disappears: on a locked invoice it still edits the practice and the notes. -->
      <Button
        variant="ghost"
        class="size-11"
        href={lock ? undefined : resolve('/invoices/[id]/edit', { id: invoice.id })}
        onclick={lock ? () => (editingTexts = true) : undefined}
        aria-label={lock ? 'Praxis und Notizen ändern' : 'Rechnung bearbeiten'}
      >
        <PencilIcon class="size-5" />
      </Button>
      <InvoiceMenu bind:this={menu} {invoice} {busy} onRun={run} onChanged={changed} {onDeleted} />
    </div>
    <p class="text-muted-foreground">
      {#if insuredPerson}
        <a
          href={resolve('/family/persons/[id]', { id: insuredPerson.person_id })}
          class={textLinkClass}
        >
          {insuredPersonLabel(insuredPerson)}
        </a>
        ·
      {/if}
      <span class="tabular-nums">{formatDate(invoice.invoice_date)}</span>
      {#if invoice.invoice_number}· Nr. {invoice.invoice_number}{/if}
      {#if invoice.provider_id}
        ·
        <a href={resolve('/providers/[id]', { id: invoice.provider_id })} class={textLinkClass}>
          Zur Praxis
        </a>
      {/if}
    </p>
    <p class="text-3xl font-bold tabular-nums">{formatEur(invoice.total_amount)}</p>
  </div>

  <p class="sr-only" role="status">{announcement}</p>

  <InvoiceSteps {steps} {busy} {hrefOf} onAction={act}>
    {#snippet clarification()}
      <InvoiceClarification
        {invoice}
        {insuredPerson}
        {busy}
        bind:view={clarificationView}
        bind:form={clarificationForm}
        onChange={changeClarification}
        onProviderChanged={onChanged}
      />
    {/snippet}
  </InvoiceSteps>

  {#if error}
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  {/if}

  {#if primary && clarificationView === null}
    {@const href = hrefOf(primary.action)}
    <div class={stickyActionsClass}>
      <Button
        class="h-12 w-full text-base sm:h-11 sm:w-auto sm:px-5"
        disabled={busy}
        {href}
        onclick={href ? undefined : () => act(primary.action)}
      >
        {primary.label}
      </Button>
    </div>
  {/if}

  {#if followUps.length > 0}<InvoiceFollowUps invoices={followUps} {year} />{/if}

  <InvoiceAmounts
    {invoice}
    {insuredPerson}
    birthDate={context.birthDate}
    history={context.incomplete ? null : context.history}
  />
  {#if invoice.positions.length > 0}
    <InvoicePositions
      positions={invoice.positions}
      initiallyOpen={invoice.status.review === 'neu'}
    />
  {/if}
  <InvoiceHistory {invoice} />

  {#if invoice.notes}
    <section class="space-y-1" aria-labelledby="invoice-notes">
      <h2 id="invoice-notes" class="text-base font-semibold">Notizen</h2>
      <p class="break-words whitespace-pre-line">{invoice.notes}</p>
    </section>
  {/if}
</div>

{#if editingTexts && lock}
  <InvoiceTextDialog
    {invoice}
    {lock}
    onSaved={() => void changed('Rechnung geändert.')}
    onQueued={(message) => toast(message)}
    onTakeBack={takeBack}
    onClose={() => (editingTexts = false)}
  />
{/if}
{#if paying}
  <PaymentDialog
    {invoice}
    offerSubmission={leadsToSubmission(invoice, radarOf)}
    onSaved={paid}
    onTransferChanged={() => void onChanged()}
    onQueued={(message) => toast(message)}
    onClose={() => (paying = false)}
  />
{/if}

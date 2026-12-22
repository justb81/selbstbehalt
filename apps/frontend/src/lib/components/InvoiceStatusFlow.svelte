<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  InvoiceStatusFlow (docs/architecture.md §5.2, issue #142; step-back issue #230):
  Presents the invoice lifecycle as four INDEPENDENT tracks — Prüfung, Klärung (mit
  der Praxis), Bezahlung (an den Arzt) and Einreichung/Erstattung (beim Versicherer) —
  each with its own actions. Payment and submission run in parallel and both unlock
  once the invoice is geprüft. The clarification track only appears when positions are
  flagged or the practice has been asked.

  This component only orchestrates (issue #419): one track card per track
  (`InvoiceReviewTrack`, `InvoiceClarificationTrack`, `InvoicePaymentTrack`,
  `InvoiceSubmissionTrack`), the refund-capture form (`InvoiceRefundForm`) and the audit trail
  (`InvoiceStatusHistory`). It owns the status-event reload every action triggers
  and the shared `busy` flag that disables the other tracks while one is running.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { onMount } from 'svelte';
  import { api, ApiError } from '#lib/api/index.js';
  import type {
    ClarificationStatus,
    InsuredPerson,
    InvoiceWithPositions,
    InvoiceStatusEvent,
    PaymentStatus,
    ReviewStatus,
  } from '@selbstbehalt/shared';
  import { clarificationFindings, shouldClarifyFirst } from '#lib/utils/clarification.js';
  import { isNonReimbursable } from '#lib/utils/reimbursability.js';
  import type { RefundFormMode } from '#lib/utils/refund-rows.js';
  import InvoiceReviewTrack from './InvoiceReviewTrack.svelte';
  import InvoiceClarificationTrack from './InvoiceClarificationTrack.svelte';
  import InvoicePaymentTrack from './InvoicePaymentTrack.svelte';
  import InvoiceSubmissionTrack from './InvoiceSubmissionTrack.svelte';
  import InvoiceRefundForm from './InvoiceRefundForm.svelte';
  import InvoiceStatusHistory from './InvoiceStatusHistory.svelte';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Card, CardContent, CardHeader } from '@selbstbehalt/ui/card';

  let {
    invoice,
    insuredPerson = null,
    onChanged,
  }: {
    invoice: InvoiceWithPositions;
    /** The treated person — names patient and sender in the question to the practice. */
    insuredPerson?: InsuredPerson | null;
    onChanged: () => void;
  } = $props();

  const status = $derived(invoice.status);
  const isGeprueft = $derived(status.review === 'geprüft');
  /**
   * The tariff reimburses nothing here, so submitting has no upside. The primary
   * action is replaced by an explanation, but not removed: the user may still submit
   * (to get the insurer's own verdict on record), and no backend guard changes.
   */
  const nothingToSubmit = $derived(isNonReimbursable(invoice));

  /** What the check engine flagged and the practice could be asked about. */
  const findings = $derived(clarificationFindings(invoice.positions));
  /** Paying and submitting stay possible, but step back behind the open question. */
  const clarifyFirst = $derived(shouldClarifyFirst(status, findings));

  // ---- Status event history ------------------------------------------------

  let events = $state<InvoiceStatusEvent[]>([]);
  let eventsLoading = $state(false);
  let eventsError = $state<string | null>(null);

  async function loadEvents() {
    eventsLoading = true;
    eventsError = null;
    try {
      events = await api.invoices.events(invoice.id);
    } catch (e) {
      eventsError =
        e instanceof ApiError || e instanceof Error
          ? e.message
          : 'Statusverlauf konnte nicht geladen werden.';
    } finally {
      eventsLoading = false;
    }
  }

  onMount(loadEvents);

  /** Every lifecycle action reloads the trail and lets the page refetch the invoice. */
  async function afterAction() {
    await loadEvents();
    onChanged();
  }

  // ---- Review / clarification / payment track actions ----------------------

  let actioning = $state(false);
  let actionError = $state<string | null>(null);

  async function run(change: () => Promise<unknown>) {
    actioning = true;
    actionError = null;
    try {
      await change();
      await afterAction();
    } catch (e) {
      actionError =
        e instanceof ApiError || e instanceof Error ? e.message : 'Statuswechsel fehlgeschlagen.';
    } finally {
      actioning = false;
    }
  }

  const runReview = (to: ReviewStatus) =>
    run(() => api.invoices.changeReview(invoice.id, { status: to }));

  const runClarification = (to: ClarificationStatus, note?: string) =>
    run(() => api.invoices.changeClarification(invoice.id, { status: to, note }));

  const runPayment = (to: PaymentStatus, paidOn?: string) =>
    run(() =>
      api.invoices.changePayment(invoice.id, {
        status: to,
        ...(to === 'bezahlt' ? { paid_on: paidOn || null } : {}),
      }),
    );

  // ---- Submission track ----------------------------------------------------

  let reverting = $state(false);

  function goToSubmit() {
    void goto(resolve('/invoices/[id]/submit', { id: invoice.id }));
  }

  // ---- Refund capture (eingereicht → erstattet, or its "Bearbeiten") -------

  let refundMode = $state<RefundFormMode | null>(null);
  let refunding = $state(false);

  /** Note of the stored refund, pre-filled when correcting an existing one. */
  const storedRefundNote = $derived(events.find((e) => e.status === 'erstattet')?.note ?? '');

  const busy = $derived(actioning || refunding || reverting);
</script>

<Card>
  <CardHeader class="pb-3">
    <p class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Workflow</p>
  </CardHeader>
  <CardContent class="space-y-4">
    <InvoiceReviewTrack {status} {busy} onChange={runReview} />

    {#if findings.length > 0 || status.clarification !== 'keine_rückfrage'}
      <InvoiceClarificationTrack
        {invoice}
        {insuredPerson}
        {findings}
        {busy}
        onChange={runClarification}
      />
    {/if}

    <InvoicePaymentTrack
      {status}
      {isGeprueft}
      {clarifyFirst}
      {busy}
      onChange={runPayment}
      onOpenForm={() => (actionError = null)}
    />

    <InvoiceSubmissionTrack
      invoiceId={invoice.id}
      {status}
      {isGeprueft}
      {nothingToSubmit}
      {clarifyFirst}
      {busy}
      bind:reverting
      onSubmitStep={goToSubmit}
      onCaptureRefund={(mode) => (refundMode = mode)}
      onReverted={afterAction}
    />

    {#if actionError}
      <Alert variant="destructive">
        <AlertDescription>{actionError}</AlertDescription>
      </Alert>
    {/if}

    {#if refundMode}
      <InvoiceRefundForm
        {invoice}
        mode={refundMode}
        initialNote={refundMode === 'edit' ? storedRefundNote : ''}
        bind:pending={refunding}
        onSaved={async () => {
          refundMode = null;
          await afterAction();
        }}
        onCancel={() => (refundMode = null)}
      />
    {/if}

    <InvoiceStatusHistory {events} loading={eventsLoading} error={eventsError} />
  </CardContent>
</Card>

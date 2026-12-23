<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Start page „Heute" (docs/architecture.md §5.2): what there is to do, one next step per
  invoice, most urgent first. Below it what is running without the user, and per person
  whether submitting pays off yet. The rules live in `#lib/utils/today-tasks.ts`; figures
  about a whole year belong to /stats.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
  import ClockIcon from '@lucide/svelte/icons/clock';
  import { toast } from 'svelte-sonner';
  import {
    formatDate,
    formatEur,
    insuredPersonLabel,
    leistungsjahrOf,
    type Contract,
    type InsuredPerson,
    type Invoice,
    type InvoiceWithPositions,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card, CardContent } from '@selbstbehalt/ui/card';
  import { Progress } from '@selbstbehalt/ui/progress';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api, serverStatus } from '#lib/api/index.js';
  import { resolvePaymentReminderLeadDays, settings } from '#lib/stores/settings.js';
  import { settledTuple } from '#lib/utils/partial-load.js';
  import { ampelPriority } from '#lib/utils/selbstbehalt-radar.js';
  import {
    awaitsSettlement,
    buildTodayOverview,
    createRadarLookup,
    leadsToSubmission,
    submissionOutlook,
    taskReasons,
    taskTitle,
    waitingReason,
    type TodayTask,
  } from '#lib/utils/today-tasks.js';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import PaymentDialog from '#lib/components/PaymentDialog.svelte';
  import TodayRow from '#lib/components/TodayRow.svelte';
  import { REASON_CLASS } from '#lib/components/today-reason.js';
  import { Skeleton } from '#lib/components/ui/skeleton/index.js';

  /** A list longer than this starts folded, so the sections below stay in reach. */
  const FOLD_AFTER = 5;

  // ---- State ----
  let invoices = $state<InvoiceWithPositions[]>([]);
  /** `null` = did not load, kept apart from "there are none" (issue #381). */
  let insuredPersons = $state<InsuredPerson[] | null>(null);
  let contracts = $state<Contract[] | null>(null);
  let loading = $state(true);
  let hasError = $state(false);

  let allTasksShown = $state(false);
  let allWaitingShown = $state(false);
  let paying = $state<InvoiceWithPositions | null>(null);
  let heading = $state<HTMLHeadingElement | null>(null);

  async function load() {
    loading = true;
    hasError = false;
    const [loadedInvoices, loadedPersons, loadedContracts] = settledTuple(
      await Promise.allSettled([
        // With positions: they carry the flags and the amounts per Leistungsjahr (#463).
        api.invoices.listWithPositions(),
        api.insured.listAll(),
        api.contracts.list(),
      ]),
    );
    // Without the invoices there is nothing to say, and an empty list would claim that
    // everything is done (issue #381).
    hasError = loadedInvoices === null;
    invoices = loadedInvoices ?? [];
    insuredPersons = loadedPersons;
    contracts = loadedContracts;
    loading = false;
  }

  onMount(load);

  // Reload once the server comes back (issue #381), so the retry in the global
  // hint actually refreshes the page instead of only clearing the message. A
  // plain `let`, not `$state`: the effect must not re-run on its own write.
  let lastRecovery = $serverStatus.recoveries;
  $effect(() => {
    const { recoveries } = $serverStatus;
    if (recoveries === lastRecovery) return;
    lastRecovery = recoveries;
    void load();
  });

  // ---- What to show ----
  const radarOf = $derived(
    createRadarLookup(insuredPersons ?? [], invoices, {
      discountRate: $settings.discountRate,
      claimFreeProbability: $settings.claimFreeProbability,
    }),
  );
  const overview = $derived(
    buildTodayOverview(
      invoices,
      {
        leadDays: resolvePaymentReminderLeadDays($settings),
        termDays: $settings.defaultPaymentTermDays,
      },
      radarOf,
    ),
  );
  const first = $derived(overview.tasks.at(0));
  const later = $derived(overview.tasks.slice(1));
  const shownLater = $derived(allTasksShown ? later : later.slice(0, FOLD_AFTER));
  const shownWaiting = $derived(
    allWaitingShown ? overview.waiting : overview.waiting.slice(0, FOLD_AFTER),
  );

  const summary = $derived.by(() => {
    const n = overview.tasks.length;
    if (n === 0) return 'Gerade ist nichts zu tun.';
    const tasks = `${n} ${n === 1 ? 'Aufgabe' : 'Aufgaben'}`;
    return overview.payableTotal > 0
      ? `${tasks} · ${formatEur(overview.payableTotal)} zu bezahlen`
      : tasks;
  });

  const year = leistungsjahrOf(new Date());
  // Most actionable person first (issue #261).
  const outlooks = $derived(
    (insuredPersons ?? [])
      .flatMap((person) => {
        const radar = radarOf(person.id, year);
        return radar
          ? [{ person, radar, awaiting: awaitsSettlement(invoices, person.id, year) }]
          : [];
      })
      .sort((a, b) => ampelPriority(a.radar.state) - ampelPriority(b.radar.state)),
  );

  /** The insurer, where someone is listed once per contract and the name says too little. */
  function insurerOf({ person_id, contract_id }: InsuredPerson): string | null {
    const isOnlyOne = outlooks.filter(({ person }) => person.person_id === person_id).length < 2;
    if (isOnlyOne) return null;
    return contracts?.find(({ id }) => id === contract_id)?.insurer_name ?? null;
  }

  const personNames = $derived(
    new Map((insuredPersons ?? []).map((person) => [person.id, insuredPersonLabel(person)])),
  );
  /** The treated person, where a household has more than one. */
  const personOf = (invoice: Invoice): string | null =>
    personNames.size > 1 ? (personNames.get(invoice.insured_person_id) ?? null) : null;

  // ---- Actions ----
  const invoiceHref = (invoice: Invoice) => resolve('/invoices/[id]', { id: invoice.id });
  const submitHref = (invoice: Invoice) => resolve('/invoices/[id]/submit', { id: invoice.id });
  const refundHref = (invoice: Invoice) => resolve('/invoices/[id]/refund', { id: invoice.id });

  /** The one button of a task; without `href` it opens the payment dialog. */
  function actionOf({ step, invoice }: TodayTask): { label: string; href?: string } {
    switch (step) {
      case 'pruefen':
        return { label: 'Prüfen', href: invoiceHref(invoice) };
      case 'klaeren':
        return {
          label: invoice.status.clarification === 'in_klärung' ? 'Eintragen' : 'Klären',
          href: invoiceHref(invoice),
        };
      case 'bezahlen':
        return { label: invoice.iban ? 'Überweisen' : 'Ist bezahlt' };
      case 'einreichen':
        return { label: 'Einreichen', href: submitHref(invoice) };
    }
  }

  /** Takes over the changed invoice; the lists follow without a reload. */
  function replaceInvoice(updated: Invoice) {
    invoices = invoices.map((i) => (i.id === updated.id ? { ...i, ...updated } : i));
  }

  async function paymentSaved(updated: Invoice, thenSubmit: boolean) {
    if (thenSubmit) {
      await goto(submitHref(updated));
      return;
    }
    replaceInvoice(updated);
    toast.success(`${updated.provider_name} ist als bezahlt gespeichert.`, {
      action: { label: 'Rückgängig', onClick: () => void undoPayment(updated) },
    });
    // The button that opened the dialog is gone together with its task.
    await tick();
    heading?.focus();
  }

  async function undoPayment(invoice: Invoice) {
    try {
      replaceInvoice(await api.invoices.changePayment(invoice.id, { status: 'offen' }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Rückgängig machen fehlgeschlagen.');
    }
  }

  const sectionTitleClass = 'text-base font-semibold';
  const personLinkClass =
    '-mx-1 block space-y-2 rounded-md px-1 py-2 no-underline text-foreground hover:bg-muted/50';
</script>

<svelte:head><title>Heute · selbstbehalt</title></svelte:head>

{#snippet taskButton(task: TodayTask, primary: boolean)}
  {@const action = actionOf(task)}
  <Button
    variant={primary ? 'default' : 'outline'}
    class={cn('h-11 px-4', primary && 'flex-1 text-base sm:flex-none')}
    href={action.href}
    onclick={action.href ? undefined : () => (paying = task.invoice)}
    aria-label={`${action.label}: ${task.invoice.provider_name}`}
  >
    {action.label}
  </Button>
{/snippet}

{#snippet unfold(hidden: number, onclick: () => void)}
  {#if hidden > 0}
    <Button variant="ghost" class="h-11 w-full" {onclick}>
      {hidden === 1 ? '1 weitere anzeigen' : `${hidden} weitere anzeigen`}
    </Button>
  {/if}
{/snippet}

<div class="container mx-auto max-w-5xl space-y-6 py-4 sm:px-4 sm:py-8">
  <div class="space-y-1">
    <h1 bind:this={heading} tabindex="-1" class="text-2xl font-bold tracking-tight outline-none">
      Heute zu tun
    </h1>
    {#if !loading && !hasError}
      <p class="text-muted-foreground tabular-nums">{summary}</p>
    {/if}
  </div>

  {#if loading}
    <span class="sr-only" role="status" aria-live="polite">Aufgaben werden geladen …</span>
    <div class="grid gap-6 lg:grid-cols-[3fr_2fr]" aria-hidden="true">
      <div class="space-y-6">
        <Skeleton class="h-52 rounded-xl" />
        <Skeleton class="h-36 rounded-xl" />
      </div>
      <Skeleton class="h-36 rounded-xl" />
    </div>
  {:else if hasError}
    <ErrorState
      title="Daten konnten nicht geladen werden"
      message="Deine Rechnungen sind gerade nicht abrufbar. Was zu tun ist, lässt sich deshalb nicht sagen."
      onRetry={load}
    />
  {:else if insuredPersons?.length === 0 && invoices.length === 0}
    {#if contracts?.length === 0}
      <EmptyState message="Noch keine Verträge angelegt.">
        {#snippet action()}
          <Button href={resolve('/family/contracts/new')}>Ersten Vertrag anlegen</Button>
        {/snippet}
      </EmptyState>
    {:else}
      <EmptyState message="Noch niemand mit einer Versicherung angelegt.">
        {#snippet action()}
          <Button href={resolve('/family')}>Zur Familie</Button>
        {/snippet}
      </EmptyState>
    {/if}
  {:else}
    {#if insuredPersons === null}
      <ErrorState
        variant="warning"
        message="Die versicherten Personen konnten nicht geladen werden. Ob sich Einreichen lohnt, steht deshalb nicht hier."
        onRetry={load}
      />
    {/if}

    <div class="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <div class="min-w-0 space-y-6">
        {#if first}
          <Card>
            <CardContent class="space-y-4">
              <div class="space-y-1">
                {#each taskReasons(first) as reason (reason.text)}
                  <p class={cn('flex items-center gap-2', REASON_CLASS[reason.tone])}>
                    {#if first.step === 'bezahlen'}
                      <ClockIcon class="size-4 shrink-0" aria-hidden="true" />
                    {/if}
                    <span class="block first-letter:uppercase">{reason.text}</span>
                  </p>
                {/each}
                <h2 class="text-xl font-bold break-words">{taskTitle(first)}</h2>
                <p class="text-muted-foreground">
                  {[
                    personOf(first.invoice),
                    `Rechnung vom ${formatDate(first.invoice.invoice_date)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <p class="text-3xl font-bold tabular-nums">{formatEur(first.invoice.total_amount)}</p>
              <div class="flex gap-2">
                {@render taskButton(first, true)}
                {#if first.step === 'bezahlen' || first.step === 'einreichen'}
                  <Button
                    variant="outline"
                    class="h-11 px-4 text-base"
                    href={invoiceHref(first.invoice)}
                    aria-label={`Ansehen: ${first.invoice.provider_name}`}
                  >
                    Ansehen
                  </Button>
                {/if}
              </div>
            </CardContent>
          </Card>
        {:else}
          <Card>
            <CardContent class="flex flex-col items-start gap-4">
              <p class="flex items-center gap-2 text-base font-semibold">
                <CircleCheckIcon class="size-5 shrink-0 text-success" aria-hidden="true" />
                {invoices.length === 0 ? 'Noch keine Rechnungen erfasst' : 'Alles erledigt'}
              </p>
              <Button class="h-11 px-4 text-base" href={resolve('/invoices/new')}>
                {invoices.length === 0 ? 'Erste Rechnung erfassen' : 'Rechnung erfassen'}
              </Button>
            </CardContent>
          </Card>
        {/if}

        {#if later.length > 0}
          <section class="space-y-2" aria-labelledby="today-later">
            <h2 id="today-later" class={sectionTitleClass}>Danach</h2>
            <Card class="gap-0 py-0">
              <ul>
                {#each shownLater as task (task.invoice.id)}
                  <TodayRow
                    invoice={task.invoice}
                    href={invoiceHref(task.invoice)}
                    person={personOf(task.invoice)}
                    reasons={taskReasons(task)}
                  >
                    {#snippet action()}{@render taskButton(task, false)}{/snippet}
                  </TodayRow>
                {/each}
              </ul>
              {@render unfold(later.length - shownLater.length, () => (allTasksShown = true))}
            </Card>
          </section>
        {/if}

        {#if overview.waiting.length > 0}
          <section class="space-y-2" aria-labelledby="today-waiting">
            <h2 id="today-waiting" class={sectionTitleClass}>Läuft gerade</h2>
            <Card class="gap-0 py-0">
              <ul>
                {#each shownWaiting as entry (entry.invoice.id)}
                  {@const label = entry.waitingFor === 'ueberweisung' ? 'Ansehen' : 'Eintragen'}
                  <TodayRow
                    invoice={entry.invoice}
                    href={invoiceHref(entry.invoice)}
                    person={personOf(entry.invoice)}
                    reasons={[waitingReason(entry)]}
                  >
                    {#snippet action()}
                      <Button
                        variant="outline"
                        class="h-11 px-4"
                        href={entry.waitingFor === 'versicherer'
                          ? refundHref(entry.invoice)
                          : invoiceHref(entry.invoice)}
                        aria-label={`${label}: ${entry.invoice.provider_name}`}
                      >
                        {label}
                      </Button>
                    {/snippet}
                  </TodayRow>
                {/each}
              </ul>
              {@render unfold(
                overview.waiting.length - shownWaiting.length,
                () => (allWaitingShown = true),
              )}
            </Card>
          </section>
        {/if}
      </div>

      {#if outlooks.length > 0}
        <section class="min-w-0 space-y-2" aria-labelledby="today-outlook">
          <h2 id="today-outlook" class={sectionTitleClass}>Lohnt sich Einreichen {year}?</h2>
          <ul>
            {#each outlooks as { person, radar, awaiting } (person.id)}
              {@const insurer = insurerOf(person)}
              <li>
                <a
                  href={resolve('/family/persons/[id]', { id: person.person_id })}
                  class={personLinkClass}
                >
                  <span class="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span>
                      <span class="font-semibold">{insuredPersonLabel(person)}</span>
                      {#if insurer}
                        <span class="text-sm text-muted-foreground">{insurer}</span>
                      {/if}
                    </span>
                    <span class="text-sm text-muted-foreground tabular-nums">
                      {submissionOutlook(radar, awaiting)}
                    </span>
                  </span>
                  <!-- Decorative: the text above says the same. -->
                  <Progress
                    class="h-1.5"
                    value={radar.gcpThreshold > 0
                      ? Math.min(100, (radar.R_Y / radar.gcpThreshold) * 100)
                      : 0}
                    aria-hidden="true"
                  />
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}
</div>

{#if paying}
  <PaymentDialog
    invoice={paying}
    offerSubmission={leadsToSubmission(paying, radarOf)}
    onSaved={paymentSaved}
    onTransferChanged={replaceInvoice}
    onQueued={(message) => toast(message)}
    onClose={() => (paying = null)}
  />
{/if}

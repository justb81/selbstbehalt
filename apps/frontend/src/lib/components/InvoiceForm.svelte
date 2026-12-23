<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Shared invoice form used by both the create page (/invoices/new) and the edit
  page (/invoices/[id]/edit). It is a thin wrapper (issue #169) around
  @selbstbehalt/medic-invoice-check's <InvoiceReview>, which owns the capture, the
  Rechnungskopf and the checked GOÄ/GOZ positions. This wrapper adds only what is
  tariff-/backend-specific, through the review's snippets, so that none of it shows while
  capturing:
    - versicherte Person, recognised from the scanned text (person-recognition.ts),
    - the practice, recognised by its name (provider-recognition.ts),
    - where the money goes, read from the text (transfer-recognition.ts),
    - Notizen,
    - the per-position reimbursement (`eligible_amount`) via erstattungs-engine,
      plus the summary line that explains a reduced or zero result before saving,
    - the OCR opt-out (raw OCR saved by default), and
    - assembling + saving the payload.
  Mode-specific: create starts with the capture and offers the OCR opt-out; edit
  pre-fills from initialData and offers "Positionen neu einlesen" when ocr_raw is stored.
-->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import {
    BENEFIT_CATEGORY_LABELS,
    formatEur,
    isNonScheduleCategory,
    isSimilarProvider,
    roundCents,
    todayIso,
    type InvoicePositionInput,
    type InvoiceWithPositions,
    type Provider,
    type ProviderType,
  } from '@selbstbehalt/shared';
  import {
    InvoiceReview,
    type ReviewPositionRow,
    type ScanResult,
  } from '@selbstbehalt/medic-invoice-check';
  import { settings } from '#lib/stores/settings.js';
  import { computeErstattung, type ErstattungPosition } from '#lib/utils/erstattungs-engine.js';
  import { resolveInvoiceBenefitCategories } from '#lib/utils/benefit-category.js';
  import { aggregatePriorClaims, type PriorClaimsInvoice } from '#lib/utils/prior-claims.js';
  import { Button } from '@selbstbehalt/ui/button';
  import { Label } from '@selbstbehalt/ui/label';
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import InvoicePersonField from '#lib/components/InvoicePersonField.svelte';
  import InvoiceProviderQuestion from '#lib/components/InvoiceProviderQuestion.svelte';
  import InvoiceTransfer from '#lib/components/InvoiceTransfer.svelte';
  import ProviderHint from '#lib/components/ProviderHint.svelte';
  import { suggestPerson, type PersonOption } from '#lib/utils/person-recognition.js';
  import {
    findProvider,
    noteOnProvider,
    suggestProvider,
    type ProviderSuggestion,
  } from '#lib/utils/provider-recognition.js';
  import {
    compactTransfer,
    defaultReference,
    type KnownAccount,
    type TransferData,
  } from '#lib/utils/transfer.js';
  import { recogniseTransfer } from '#lib/utils/transfer-recognition.js';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import ErrorState from '#lib/components/ErrorState.svelte';

  // ---------------------------------------------------------------------------
  // Types
  // ---------------------------------------------------------------------------

  export type FormPayload = {
    insured_person_id: string;
    invoice_date: string;
    /** Zahlungsziel (#288); null when the field was cleared. */
    payment_due_date: string | null;
    invoice_number: string | null;
    provider_name: string;
    provider_type: ProviderType | null;
    /** What the scan read instead of the name, so the practice is recognised next time. */
    provider_alias: string | undefined;
    /** The name is the right spelling for all invoices of the practice so far. */
    rename_provider: boolean | undefined;
    total_amount: number;
    /** IBAN, payee and reference; `null` = unknown, the practice, the invoice number. */
    transfer: TransferData;
    notes: string | null;
    ocr_raw: string | null;
    positions: InvoicePositionInput[];
  };

  // ---------------------------------------------------------------------------
  // Props
  // ---------------------------------------------------------------------------

  let {
    mode,
    initialData = undefined,
    insuredOptions,
    providers = null,
    accounts = [],
    cancel,
    disabled = false,
    saving = false,
    formError = null,
    sharedFile = null,
    openCamera = false,
    leaveHref = undefined,
    invoiceHistory = undefined,
    onSave,
  }: {
    mode: 'create' | 'edit';
    initialData?: InvoiceWithPositions;
    /**
     * Selectable versicherte Personen. `birthDate` is the natural person's
     * `persons.birth_date` — it feeds the Erstattungs-Engine's age-bound limits and
     * may legitimately be absent (the engine then skips them with a note).
     */
    insuredOptions: PersonOption[];
    /**
     * Practices known so far. `null` when they did not load: saving still links by the
     * name, the form only cannot say so.
     */
    providers?: Provider[] | null;
    /** Accounts of earlier invoices: they settle a misread IBAN and name its holder. */
    accounts?: KnownAccount[];
    /** Snippet rendered next to the submit button — typically a cancel link from the parent. */
    cancel?: Snippet;
    disabled?: boolean;
    saving?: boolean;
    formError?: string | null;
    /** A file handed in from the PWA share target (issue #158); scanned automatically. */
    sharedFile?: File | null;
    /** Start with the open camera on a device made for it. */
    openCamera?: boolean;
    /** Where closing that camera leads. */
    leaveHref?: string;
    /**
     * Loads the selected person's already-captured invoices (positions included), so
     * the Erstattungs-Engine can measure a cap that spans invoices against what they
     * already used up (issue #370). Without it the form computes as if nothing had
     * been reimbursed yet.
     */
    invoiceHistory?: (insuredPersonId: string) => Promise<PriorClaimsInvoice[]>;
    onSave: (payload: FormPayload) => void;
  } = $props();

  // ---------------------------------------------------------------------------
  // State — initialised once from props; the form then owns its own state. The
  // Rechnungskopf + positions live in <InvoiceReview> and are bound back here so
  // this wrapper can assemble the save payload. untrack() marks the initial-value
  // reads as intentionally non-reactive.
  // ---------------------------------------------------------------------------

  /** What the user (or the stored invoice) says; it always beats the recognised person. */
  let chosenPersonId = $state<string | null>(untrack(() => initialData?.insured_person_id ?? null));
  let notes = $state(untrack(() => initialData?.notes ?? ''));

  let invoiceDate = $state(untrack(() => initialData?.invoice_date ?? todayIso()));
  // Empty in create mode: <InvoiceReview> then prefills it from the Rechnungsdatum
  // plus the configured Standard-Zahlungsfrist (issue #288).
  let paymentDueDate = $state(untrack(() => initialData?.payment_due_date ?? ''));
  let invoiceNumber = $state(untrack(() => initialData?.invoice_number ?? ''));
  let providerName = $state(untrack(() => initialData?.provider_name ?? ''));
  let providerType = $state<ProviderType>(untrack(() => initialData?.provider_type ?? 'arzt'));
  let totalAmount = $state<number>(untrack(() => initialData?.total_amount ?? 0));

  function rowFromPosition(p: InvoiceWithPositions['positions'][number]): ReviewPositionRow {
    const quantity = p.quantity ?? 1;
    // Non-fee-schedule positions are edited as Anzahl × Basis. Older Auslagenersatz
    // rows were stored with base_amount = 0 (only charged_amount was kept); backfill a
    // sensible Basis so the recomputed Gesamtbetrag doesn't collapse to 0 on edit.
    const base_amount =
      isNonScheduleCategory(p.goae_category) && !p.base_amount && p.charged_amount > 0
        ? roundCents(p.charged_amount / quantity)
        : p.base_amount;
    return {
      goae_number: p.goae_number,
      goae_category: p.goae_category ?? null,
      quantity,
      treatment_date: p.treatment_date ?? '',
      description: p.description ?? '',
      multiplier: p.multiplier,
      base_amount,
      charged_amount: p.charged_amount,
      is_valid: p.is_valid ?? null,
      flag_reason: p.flag_reason ?? null,
      confidence: 1,
      // A stored benefit_category is authoritative (previously resolved or a manual
      // override): carry it and pin it so the review's auto-revalidation keeps it
      // instead of re-deriving from the fee table. Legacy rows without one (null)
      // stay unpinned and are seeded on revalidation.
      benefit_category: p.benefit_category ?? null,
      benefit_category_overridden: p.benefit_category != null,
    };
  }

  let positions = $state<ReviewPositionRow[]>(
    untrack(() => initialData?.positions.map(rowFromPosition) ?? []),
  );
  let scanResult = $state<ScanResult | null>(null);

  // OCR raw text is saved by default — users can opt out before saving.
  let saveOcrRaw = $state(true);

  const hasScan = $derived(scanResult !== null);

  const personSuggestion = $derived(suggestPerson(insuredOptions, scanResult?.ocrText ?? null));
  const insuredPersonId = $derived(
    chosenPersonId ?? (personSuggestion.kind === 'preselect' ? personSuggestion.optionId : ''),
  );

  // ---------------------------------------------------------------------------
  // Practice — a known name brings its kind along; a name that only looks like a known
  // one becomes a question (§6.1).
  // ---------------------------------------------------------------------------

  const readProvider = $derived(scanResult?.parsed.providerName ?? '');
  const providerSuggestion = $derived(
    scanResult && providers
      ? suggestProvider(providers, scanResult.parsed.providerName, scanResult.ocrText)
      : null,
  );
  /** The question answered with „Andere Praxis"; the next scan may ask again. */
  let declinedProvider = $state.raw<ProviderSuggestion | null>(null);
  /** Goes away by itself as soon as the user types another name. */
  const providerQuestion = $derived(
    providerSuggestion?.kind === 'ask' &&
      providerSuggestion !== declinedProvider &&
      providerName.trim() === readProvider
      ? providerSuggestion
      : null,
  );
  const knownProvider = $derived(providers ? findProvider(providers, providerName) : null);
  /** The practice the stored invoice belongs to. */
  const currentProvider = $derived(
    providers?.find((provider) => provider.id === initialData?.provider_id) ?? null,
  );
  /** Whether a new name is meant for all invoices of the practice; `null` = not said. */
  let renameProvider = $state<boolean | null>(null);

  $effect(() => {
    if (providerSuggestion?.kind === 'known') providerName = providerSuggestion.provider.name;
  });
  $effect(() => {
    // What the stored invoice was billed as counts until something new is read or typed.
    if (scanResult === null && knownProvider?.id === initialData?.provider_id) return;
    if (knownProvider?.provider_type) providerType = knownProvider.provider_type;
  });

  function answerProvider(provider: Provider | null) {
    if (provider) providerName = provider.name;
    else {
      declinedProvider = providerSuggestion;
      void review?.editProvider();
    }
  }

  function providerHints(): Pick<FormPayload, 'provider_alias' | 'rename_provider'> {
    const note = noteOnProvider(providers ?? [], providerName, currentProvider);
    return {
      // Something wholly different is no misreading, but maybe a billing service.
      provider_alias:
        readProvider && isSimilarProvider(readProvider, providerName) ? readProvider : undefined,
      rename_provider: note?.kind === 'rename' ? (renameProvider ?? note.likely) : undefined,
    };
  }

  // ---------------------------------------------------------------------------
  // Transfer — read from the text until the user changes it (§6.1).
  // ---------------------------------------------------------------------------

  /** What the user (or the stored invoice) says; it always beats what was read. */
  let chosenTransfer = $state.raw<TransferData | null>(
    untrack(() =>
      initialData?.iban
        ? {
            iban: initialData.iban,
            payee_name: initialData.payee_name ?? null,
            payment_reference: initialData.payment_reference ?? null,
          }
        : null,
    ),
  );
  const readTransfer = $derived(
    recogniseTransfer(scanResult?.ocrText ?? initialData?.ocr_raw ?? '', accounts),
  );
  /**
   * Read as the sender, while the text names a practice as well: then it is the billing
   * service that gets the money.
   */
  const readBillingService = $derived(
    providerSuggestion?.kind === 'ask' &&
      providerSuggestion.reason === 'named' &&
      providerName.trim() !== readProvider
      ? readProvider || null
      : null,
  );
  const transfer = $derived<TransferData>(
    chosenTransfer ?? {
      iban: readTransfer.iban,
      payee_name: readTransfer.payee_name ?? (readTransfer.iban ? readBillingService : null),
      payment_reference: readTransfer.payment_reference,
    },
  );

  // Edit-mode re-parse source: the review shows "Positionen neu einlesen" only
  // when there is stored raw OCR and the invoice is still 'neu'.
  const reparseOcrRaw = $derived(
    mode === 'edit' && initialData?.ocr_raw && initialData?.status.review === 'neu'
      ? initialData.ocr_raw
      : null,
  );

  // ---------------------------------------------------------------------------
  // Reimbursement (eligible_amount) — tariff-dependent, computed here from the
  // reviewed positions' benefit_category (set by the fee-table lookup in the
  // review component) plus the insured person's included_benefits. Shown as a
  // summary line below, so a reduced or zero result is visible *before* saving,
  // and assembled into the save payload.
  // ---------------------------------------------------------------------------

  /**
   * The tariff benefit category resolved and persisted for each position — via the
   * shared {@link resolveInvoiceBenefitCategories} helper. Also fed to the
   * Erstattungs-Engine and stored on the position so the per-category refund entry can
   * group without a fee-table re-lookup.
   */
  const benefitCategories = $derived(resolveInvoiceBenefitCategories(positions, providerType));

  const selectedOption = $derived(insuredOptions.find((o) => o.id === insuredPersonId));
  const selectedInsuredPerson = $derived(selectedOption?.insuredPerson);

  /**
   * The selected person's other invoices — the volume they already used up of a
   * `jahr`/`lebenslang` limit or the Zahnstaffel (issue #370). Loaded per person and
   * memoised, since the selection can change while capturing.
   *
   * A failed load must not block capturing — but it must not be silent either: an
   * empty history makes every cross-invoice cap (`jahr`/`lebenslang`, Zahnstaffel,
   * #370) look unused, so `computeErstattung` returns an **overstated** amount that
   * would be saved as `eligible_amount`. While the history is missing the estimate
   * is therefore reported as *unknown* (`null`) rather than as a wrong number —
   * the same rule the model already holds for `eligible_amount` (issue #396).
   */
  const historyCache = new SvelteMap<string, PriorClaimsInvoice[]>();
  let history = $state<PriorClaimsInvoice[]>([]);
  let historyFailed = $state(false);
  /** Guards against a slow load for a person the user has since switched away from. */
  let historyToken = 0;

  function loadHistory(
    personId: string,
    load: (insuredPersonId: string) => Promise<PriorClaimsInvoice[]>,
  ) {
    const token = ++historyToken;
    history = [];
    historyFailed = false;
    void load(personId)
      .then((invoices) => {
        historyCache.set(personId, invoices);
        if (token === historyToken) history = invoices;
      })
      .catch(() => {
        if (token === historyToken) historyFailed = true;
      });
  }

  $effect(() => {
    const personId = insuredPersonId;
    const load = invoiceHistory;
    const cached = personId ? historyCache.get(personId) : undefined;
    if (cached) {
      history = cached;
      historyFailed = false;
      return;
    }
    history = [];
    historyFailed = false;
    if (!load || !personId) return;
    loadHistory(personId, load);
  });

  function retryHistory() {
    if (insuredPersonId && invoiceHistory) loadHistory(insuredPersonId, invoiceHistory);
  }

  /**
   * The reimbursement breakdown for the current positions, or `null` when the tariff
   * cannot be evaluated at all (no `included_benefits` or no `start_date` on the
   * insured person) — then every `eligible_amount` stays `null`, i.e. "unknown",
   * which is deliberately different from a computed 0 € ("not reimbursable").
   */
  const erstattung = $derived.by(() => {
    if (!(selectedInsuredPerson?.included_benefits && selectedInsuredPerson.start_date))
      return null;
    // Without the prior claims the caps look unused and the result would be too
    // high — unknown, not overstated (issue #396).
    if (historyFailed) return null;
    const erstattungPositions: ErstattungPosition[] = positions.map((p, i) => ({
      category: benefitCategories[i]!,
      chargedAmount: p.charged_amount,
      treatmentDate: p.treatment_date || invoiceDate,
    }));
    return computeErstattung({
      positions: erstattungPositions,
      benefits: selectedInsuredPerson.included_benefits,
      invoiceDate,
      coverageStart: selectedInsuredPerson.start_date,
      priorClaims: aggregatePriorClaims({
        invoices: history,
        // In edit mode the invoice is part of the loaded history: it must not consume
        // its own cap.
        excludeInvoiceId: initialData?.id ?? null,
        coverageStart: selectedInsuredPerson.start_date,
      }),
      birthDate: selectedOption?.birthDate,
    });
  });

  const eligibleAmounts = $derived(
    positions.map((_, i) => erstattung?.byPosition[i]?.eligible_amount ?? null),
  );

  /** Categories the tariff reimburses nothing for — the reason shown to the user. */
  const nonReimbursableCategories = $derived(
    (erstattung?.byCategory ?? []).filter((c) => c.eligibleAmount === 0 && c.chargedAmount > 0),
  );

  // ---------------------------------------------------------------------------
  // Submit
  // ---------------------------------------------------------------------------

  let review = $state<InvoiceReview | null>(null);
  let personField = $state<InvoicePersonField | null>(null);
  let providerField = $state<InvoiceProviderQuestion | null>(null);
  let transferField = $state<InvoiceTransfer | null>(null);
  let internalError = $state<string | null>(null);
  const displayError = $derived(internalError ?? formError);

  function handleSubmit() {
    internalError = null;
    if (!insuredPersonId) {
      personField?.demandChoice();
      return;
    }
    if (providerQuestion) {
      providerField?.demandChoice();
      return;
    }
    if (!providerName.trim()) {
      internalError = 'Bitte den Namen der Praxis eingeben.';
      return;
    }
    if (!invoiceDate) {
      internalError = 'Bitte das Rechnungsdatum eingeben.';
      return;
    }
    if (!(totalAmount > 0)) {
      internalError = 'Bitte einen Rechnungsbetrag über 0 € eingeben.';
      return;
    }
    if (transferField?.demandValid() === false) return;
    const positionInputs: InvoicePositionInput[] = positions.map((p, i) => {
      // Non-fee-schedule categories (Auslagenersatz, Arznei-/Hilfsmittel) have no
      // Ziffer/Steigerungsfaktor: clear the Ziffer and fix the Faktor at 1. The
      // Basis (Einzelpreis) is kept — the amount is Anzahl × Basis. The Ziffer field
      // stays hidden but keeps its last value while editing so a category change can
      // be undone; it's only cleared once the position is actually saved.
      const nonSchedule = isNonScheduleCategory(p.goae_category);
      return {
        goae_number: nonSchedule ? '' : p.goae_number,
        goae_category: p.goae_category,
        benefit_category: benefitCategories[i]!,
        quantity: p.quantity,
        // Positions without a date fall back to the invoice date (§5.5 Issue #139).
        treatment_date: p.treatment_date || invoiceDate,
        description: p.description.trim() || null,
        multiplier: nonSchedule ? 1 : p.multiplier,
        base_amount: p.base_amount,
        charged_amount: p.charged_amount,
        eligible_amount: eligibleAmounts[i] ?? null,
        is_valid: p.is_valid,
        flag_reason: p.flag_reason,
      };
    });

    onSave({
      insured_person_id: insuredPersonId,
      invoice_date: invoiceDate,
      payment_due_date: paymentDueDate || null,
      invoice_number: invoiceNumber.trim() || null,
      provider_name: providerName.trim(),
      provider_type: providerType,
      ...providerHints(),
      total_amount: totalAmount,
      transfer: compactTransfer(transfer, { providerName, invoiceNumber }),
      notes: notes.trim() || null,
      ocr_raw: mode === 'create' && hasScan && saveOcrRaw ? (scanResult?.ocrText ?? null) : null,
      positions: positionInputs,
    });
  }
</script>

<form
  class="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-sm"
  novalidate
  onsubmit={(e) => {
    e.preventDefault();
    handleSubmit();
  }}
>
  <!-- Rechnungskopf + Positionen + OCR scan (shared review component) -->
  <InvoiceReview
    bind:this={review}
    {mode}
    {disabled}
    {sharedFile}
    {reparseOcrRaw}
    {openCamera}
    {leaveHref}
    showBenefitCategory
    paymentTermDays={$settings.defaultPaymentTermDays}
    bind:invoiceDate
    bind:paymentDueDate
    bind:invoiceNumber
    bind:providerName
    bind:providerType
    bind:totalAmount
    bind:positions
    bind:scanResult
  >
    <!-- Right below the answer: it decides on which Selbstbehalt the invoice counts. -->
    {#snippet beforeHeader()}
      <InvoicePersonField
        bind:this={personField}
        options={insuredOptions}
        value={insuredPersonId}
        suggestion={chosenPersonId === null ? personSuggestion : null}
        {disabled}
        onChoose={(id) => (chosenPersonId = id || null)}
      />
      {#if providerQuestion}
        <InvoiceProviderQuestion
          bind:this={providerField}
          suggestion={providerQuestion}
          readName={readProvider}
          {disabled}
          onAnswer={answerProvider}
        />
      {/if}
    {/snippet}
    {#snippet providerHint(editing)}
      {#if providers && !providerQuestion}
        <ProviderHint
          {providers}
          name={providerName}
          current={currentProvider}
          {editing}
          bind:rename={renameProvider}
          {disabled}
          onPick={(provider) => (providerName = provider.name)}
        />
      {/if}
    {/snippet}
    {#snippet footer()}
      <div class="flex flex-col gap-5">
        <!-- Ohne den Rechnungsverlauf sind die rechnungsübergreifenden Grenzen (#370)
             nicht messbar; der Betrag bliebe ungedeckelt und damit zu hoch. Erfassen
             bleibt möglich, die Erstattung gilt so lange als unbekannt (issue #396). -->
        {#if historyFailed}
          <ErrorState
            title="Erstattung nicht berechenbar"
            message="Der bisherige Rechnungsverlauf konnte nicht geladen werden. Ohne ihn lassen sich Jahres- und Lebenslang-Grenzen sowie die Zahnstaffel nicht anrechnen — die Rechnung kann erfasst werden, der Erstattungsbetrag bleibt aber offen."
            onRetry={retryHistory}
          />
        {/if}

        <!-- Erstattung: what the tariff will cover, and why it is less than billed -->
        {#if erstattung && positions.length > 0}
          <div class="rounded-md border border-border p-3 space-y-1">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <span class="text-sm font-medium">Erstattungsfähig (nach Tarif)</span>
              <span class="text-sm font-semibold tabular-nums">
                {formatEur(erstattung.eligibleAmount)}
              </span>
            </div>
            {#each nonReimbursableCategories as c (c.category)}
              <p class="text-xs text-muted-foreground">
                {BENEFIT_CATEGORY_LABELS[c.category]}: {formatEur(c.chargedAmount)} — {c.note ??
                  'nicht erstattungsfähig'}
              </p>
            {/each}
            <p class="text-xs text-muted-foreground">
              Schätzung aus dem Tarif. Maßgeblich ist die später vom Versicherer gemeldete
              Erstattung.
            </p>
          </div>
        {/if}

        <InvoiceTransfer
          bind:this={transferField}
          value={transfer}
          misread={chosenTransfer ? null : readTransfer.misread}
          practice={providerName.trim() || 'Praxis'}
          reference={defaultReference(invoiceNumber, invoiceDate)}
          {disabled}
          onChange={(value) => (chosenTransfer = value)}
        />

        <!-- Notizen -->
        <div class="space-y-1.5">
          <Label for="field-notes">Notizen</Label>
          <Textarea id="field-notes" bind:value={notes} rows={2} {disabled} />
        </div>

        <!-- OCR opt-in checkbox (create mode only, after a scan) -->
        {#if mode === 'create' && hasScan}
          <div class="flex items-center gap-2">
            <Checkbox
              id="field-save-ocr-raw"
              aria-labelledby="field-save-ocr-raw-label"
              bind:checked={saveOcrRaw}
            />
            <Label
              id="field-save-ocr-raw-label"
              for="field-save-ocr-raw"
              class="cursor-pointer text-sm font-normal text-muted-foreground"
            >
              OCR-Rohtext speichern (ermöglicht späteres Neu-Einlesen; abwählen zum Verwerfen)
            </Label>
          </div>
        {/if}

        {#if mode === 'create' && positions.some((p) => p.is_valid === false)}
          <p class="text-sm text-muted-foreground">
            Du kannst auch so speichern und danach die Praxis fragen.
          </p>
        {/if}

        {#if displayError}
          <Alert variant="destructive">
            <AlertDescription>{displayError}</AlertDescription>
          </Alert>
        {/if}

        <div class="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            class="h-11 flex-1 px-5 text-base sm:flex-none"
            disabled={saving || disabled}
          >
            {saving
              ? 'Wird gespeichert …'
              : mode === 'create'
                ? 'Rechnung speichern'
                : 'Änderungen speichern'}
          </Button>
          {#if cancel}{@render cancel()}{/if}
        </div>
      </div>
    {/snippet}
  </InvoiceReview>
</form>

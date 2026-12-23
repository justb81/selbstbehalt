<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  InvoiceReview (docs/architecture.md §6.1, issue #169): the backend-free "capture and
  check an invoice" view shared by the main app and the GOÄ-Wächter demo (issue #166).

  In create mode it starts with the capture (OCRScanner) and nothing else. After a scan it
  answers first — what passes, what needs a look — and shows the read values as text; the
  fields open on request, or by themselves where something was not read. By hand and in
  edit mode the fields are open. An invoice that is hardly readable stays at the capture.

  It owns the Rechnungskopf (deliberately NO versicherte Person and NO Notizen) and the
  positions ({@link ReviewPositions}), which are re-validated automatically (debounced)
  whenever Kategorie, Ziffer, Faktor, Anzahl or Betrag changes. The host adds its own
  fields through the `beforeHeader` and `footer` snippets, both shown with the form only.

  It carries NO `eligible_amount`/Erstattung: reimbursement is tariff-dependent and
  computed by the consuming app (see apps/frontend InvoiceForm + erstattungs-engine.ts).
  `benefit_category` is seeded per row from the fee-table lookup (falling back to the
  provider default) so that the parent can run that computation without repeating the
  lookup; with `showBenefitCategory` the user can override it per position.

  All state the parent needs to save is exposed via `bind:` props.
-->
<script lang="ts">
  import { onDestroy, tick, untrack, type Snippet } from 'svelte';
  import {
    defaultBenefitCategoryForProvider,
    defaultPaymentDueDate,
    DEFAULT_PAYMENT_TERM_DAYS,
    formatDate,
    formatEur,
    isNonScheduleCategory,
    PROVIDER_TYPE_LABELS,
    providerTypeValues,
    roundCents,
    type BenefitCategory,
    type GoaeCategory,
    type ProviderType,
  } from '@selbstbehalt/shared';
  import {
    DEFAULT_CONFIDENCE_THRESHOLD,
    flagReasonOf,
    inheritTreatmentDates,
    parsedPositionToRow,
    toReviewPositions,
    type ScanResult,
  } from '../ocr/scan-flow';
  import { disposeScanOcr } from '../ocr/scan-ocr';
  import {
    SUPPORTED_INVOICE_SCHEDULES,
    categoryToSchedule,
    isAuslagenersatzDescription,
    loadFeeIndex,
    loadFeeTable,
    lookupFeeEntry,
    lookupPosition,
    parseInvoice,
    validatePositions,
    type ParsedPosition,
    type RawPosition,
  } from '@selbstbehalt/fee-rules';
  import type { ReviewPositionRow } from './invoice-review-types';
  import InvoicePagePreview from './InvoicePagePreview.svelte';
  import { isImagePagePreview, type ScanPreview } from '../ocr/preview';
  import OCRScanner, { type ScanNotice } from './OCRScanner.svelte';
  import ReviewPositions from './ReviewPositions.svelte';
  import {
    describeUnreadable,
    isUnreadable,
    missingHeaderFields,
    selectZero,
    summarizeReview,
  } from './review-checks';
  import { Button } from '@selbstbehalt/ui/button';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
  } from '@selbstbehalt/ui/select';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '@selbstbehalt/ui/collapsible';
  import CheckIcon from '@lucide/svelte/icons/check';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import RefreshCcwIcon from '@lucide/svelte/icons/refresh-ccw';
  import ScanIcon from '@lucide/svelte/icons/scan';
  import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
  import { cn } from '@selbstbehalt/ui/utils';

  // ---------------------------------------------------------------------------
  // Props — the header/positions state is owned by the parent via bind:, so the
  // parent can wrap person selection, notes, reimbursement and saving around it.
  // ---------------------------------------------------------------------------

  let {
    mode,
    disabled = false,
    /** When set (edit mode, stored raw OCR, status 'neu'): show "Positionen neu einlesen". */
    reparseOcrRaw = null,
    /** A file handed in from the PWA share target (issue #158): opens the scanner and scans it. */
    sharedFile = null,
    /**
     * Show the per-position Leistungsbereich (tariff {@link BenefitCategory}) picker,
     * seeded from the fee schedule / provider default and manually overridable. Off
     * by default so the tariff-agnostic GOÄ-Wächter demo stays reduced; the main app
     * turns it on to drive its reimbursement.
     */
    showBenefitCategory = false,
    /**
     * Default payment term in days used to prefill the Zahlungsziel from the
     * Rechnungsdatum (issue #288). Passed in so this component stays free of the
     * host app's settings; the shared default keeps other call sites unchanged.
     */
    paymentTermDays = DEFAULT_PAYMENT_TERM_DAYS,
    invoiceDate = $bindable(''),
    /** Zahlungsziel (ISO); prefilled from `invoiceDate` + {@link paymentTermDays}. */
    paymentDueDate = $bindable(''),
    invoiceNumber = $bindable(''),
    providerName = $bindable(''),
    providerType = $bindable<ProviderType>('arzt'),
    totalAmount = $bindable(0),
    positions = $bindable<ReviewPositionRow[]>([]),
    /** Set once a scan has been reviewed here; parent reads it for `ocr_raw`. */
    scanResult = $bindable<ScanResult | null>(null),
    /** Open the camera right away on a device made for it (see `OCRScanner`). */
    openCamera = false,
    /** Where closing that camera leads. */
    leaveHref = undefined,
    /** The host app's own fields, between the answer and the Rechnungskopf. */
    beforeHeader = undefined,
    /** What the host app knows about the practice, shown below its name. */
    providerHint = undefined,
    /** What the host app shows below the positions, its buttons included. */
    footer = undefined,
  }: {
    mode: 'create' | 'edit';
    disabled?: boolean;
    reparseOcrRaw?: string | null;
    sharedFile?: File | null;
    showBenefitCategory?: boolean;
    paymentTermDays?: number;
    invoiceDate?: string;
    paymentDueDate?: string;
    invoiceNumber?: string;
    providerName?: string;
    providerType?: ProviderType;
    totalAmount?: number;
    positions?: ReviewPositionRow[];
    scanResult?: ScanResult | null;
    openCamera?: boolean;
    leaveHref?: string;
    beforeHeader?: Snippet;
    /** `editing`: the name is in its field, not just text. */
    providerHint?: Snippet<[editing: boolean]>;
    footer?: Snippet;
  } = $props();

  /**
   * Display label override for the Art-picker options; falls back to the shared
   * {@link PROVIDER_TYPE_LABELS}, which carries the compact wording used in tables
   * and badges. Only the two treating types get the longer gender-inclusive form
   * that suits a form select.
   */
  const PROVIDER_TYPE_OPTION_LABELS: Partial<Record<ProviderType, string>> = {
    arzt: 'Arzt/Ärztin',
    zahnarzt: 'Zahnarzt/Zahnärztin',
  };

  const providerTypeLabel = (t: ProviderType): string =>
    PROVIDER_TYPE_OPTION_LABELS[t] ?? PROVIDER_TYPE_LABELS[t];

  /** `capture` shows the scanner alone; there is nothing to fill in yet. */
  let step = $state<'capture' | 'review'>(
    untrack(() => (mode === 'create' ? 'capture' : 'review')),
  );

  // Own copy of `sharedFile` (issue #158): cleared once the form is reached, so
  // that going back to the capture does not scan the same PDF again.
  let autoFile = $state<File | null>(null);

  $effect(() => {
    if (sharedFile) {
      autoFile = sharedFile;
    }
  });

  /**
   * Page images of the current scan, with the recognised lines mapped onto them
   * (issue #27). Memory-only: never persisted or sent to the API, and dropped
   * with the component (docs/architecture.md §8.1).
   */
  let scanPreview = $state<ScanPreview | null>(null);
  /** Recognised line the preview highlights — the row the user is checking. */
  let activeLineIndex = $state<number | null>(null);
  /** Folded where the page stands below the form; beside it, it is always shown. */
  let photoOpen = $state(false);
  let photo = $state<HTMLElement | null>(null);

  /** The user has been in the form before, so the capture offers the way back. */
  let resuming = $state(false);
  let reviewStart = $state<HTMLElement | null>(null);

  async function showReview(): Promise<void> {
    autoFile = null;
    resuming = true;
    notice = null;
    step = 'review';
    await tick();
    reviewStart?.focus();
  }

  async function showInPhoto(position: ReviewPositionRow): Promise<void> {
    photoOpen = true;
    activeLineIndex = position.line_index ?? null;
    await tick();
    photo?.scrollIntoView?.({ block: 'start' });
  }

  function readTextOf(position: ReviewPositionRow): string | null {
    return position.line_index == null
      ? null
      : (scanResult?.lines[position.line_index]?.text ?? null);
  }

  const hasScan = $derived(scanResult !== null);
  const hasPreview = $derived((scanPreview?.pages.length ?? 0) > 0);
  /**
   * Whether any previewed page actually carries pixels. A PDF read from its text
   * layer has pages but no images (#278), so the copy around the preview must not
   * promise a picture that isn't there (#362).
   */
  const hasPageImage = $derived(scanPreview?.pages.some(isImagePagePreview) ?? false);
  const photoLabel = $derived.by(() => {
    if (!hasPageImage) return 'Rechnungstext aus dem PDF';
    const pages = scanPreview?.documentPageCount ?? 1;
    return `Gescannte Vorlage, ${pages === 1 ? '1 Seite' : `${pages} Seiten`}`;
  });
  const lowConfidence = $derived(
    scanResult !== null && scanResult.meanConfidence < DEFAULT_CONFIDENCE_THRESHOLD,
  );
  // ---------------------------------------------------------------------------
  // Rechnungskopf — text after a scan, fields on request
  // ---------------------------------------------------------------------------

  let headerOpen = $state(false);
  /** Required fields the scan left open, named above the fields. */
  let unreadFields = $state.raw<string[]>([]);
  let headerHeading = $state<HTMLElement | null>(null);
  let headerPencil = $state<HTMLElement | null>(null);
  let providerInput = $state<HTMLInputElement | null>(null);

  const headerComplete = $derived(
    providerName.trim() !== '' && invoiceDate !== '' && totalAmount > 0,
  );
  const headerLine = $derived(
    [
      PROVIDER_TYPE_LABELS[providerType],
      `Rechnung vom ${formatDate(invoiceDate)}`,
      paymentDueDate && `zahlbar bis ${formatDate(paymentDueDate)}`,
      invoiceNumber && `Nr. ${invoiceNumber}`,
    ]
      .filter(Boolean)
      .join(' · '),
  );

  async function setHeaderOpen(open: boolean): Promise<void> {
    headerOpen = open;
    if (!open) unreadFields = [];
    await tick();
    (open ? headerHeading : headerPencil)?.focus();
  }

  /** Brings the user into the field with the name of the practice. */
  export async function editProvider(): Promise<void> {
    headerOpen = true;
    await tick();
    providerInput?.focus();
    providerInput?.select();
  }

  // ---------------------------------------------------------------------------
  // Zahlungsziel (issue #288) — unless it was set explicitly (by the user, a
  // stored value, or the parser), it tracks `invoiceDate` + the default term, so
  // correcting the Rechnungsdatum moves the due date along with it.
  // ---------------------------------------------------------------------------

  let dueDatePinned = $state(paymentDueDate !== '');

  $effect(() => {
    if (dueDatePinned || !invoiceDate) return;
    const derived = defaultPaymentDueDate(invoiceDate, paymentTermDays);
    if (paymentDueDate !== derived) paymentDueDate = derived;
  });

  // ---------------------------------------------------------------------------
  // Rechnungsbetrag — follows the sum of the positions until the invoice itself
  // states one (read from the scan, typed by the user, or stored with a deviating
  // value). From then on it is pinned and only compared: a gap means a line is
  // missing, misread, or something is deducted below the positions.
  // ---------------------------------------------------------------------------

  const positionSum = $derived(sumOfPositions());

  /** Whether `totalAmount` came from the invoice rather than from the positions. */
  let totalStated = $state(totalAmount !== sumOfPositions());
  /** An emptied field states nothing, so the next recalculation fills it again. */
  const totalPinned = $derived(totalStated && totalAmount > 0);

  /** Rechnungsbetrag − Σ positions: positive when positions are missing. */
  const totalGap = $derived(
    totalPinned && positions.length > 0 ? roundCents(totalAmount - positionSum) : 0,
  );

  /** What the review of a scan answers first. */
  const summary = $derived(
    hasScan
      ? summarizeReview({ positions, totalGap, totalStated: totalPinned, lowConfidence })
      : null,
  );

  function sumOfPositions(): number {
    return roundCents(positions.reduce((s, p) => s + (p.charged_amount || 0), 0));
  }

  /** Takes over the total of freshly read positions: the printed one, else their sum. */
  function applyReadTotal(printedTotal: number | null) {
    totalStated = printedTotal !== null;
    if (printedTotal !== null) totalAmount = printedTotal;
    else if (positions.length > 0) totalAmount = positionSum;
  }

  /** Takes over freshly read rows together with the total the invoice prints. */
  function adoptRows(rows: ReviewPositionRow[], printedTotal: number | null) {
    positions = rows;
    applyReadTotal(printedTotal);
  }

  /** Follows a changed position, unless the invoice states the total itself. */
  function recalcTotal() {
    if (totalPinned) return;
    totalStated = false;
    totalAmount = positionSum;
  }

  function adoptPositionSum() {
    totalStated = false;
    recalcTotal();
  }

  /** The capture was too bad to go on with; the scanner says so and offers the ways out. */
  let notice = $state.raw<ScanNotice | null>(null);

  function onScanned(result: ScanResult, preview: ScanPreview): void {
    if (isUnreadable(result)) {
      const image = preview.pages.find(isImagePagePreview)?.image ?? null;
      const found = describeUnreadable(result);
      notice = image
        ? {
            title: 'Die Rechnung ist kaum lesbar',
            text: `${found} Am besten flach hinlegen und bei Tageslicht fotografieren.`,
            image,
          }
        : // The text of a PDF is read exactly, so a better picture would not help.
          { title: 'In dem PDF ist keine Rechnung zu erkennen', text: found, image };
      // What the user already has in the form is worth more than this.
      if (!resuming) adoptScan(result, preview);
      return;
    }
    notice = null;
    adoptScan(result, preview);
    void showReview();
  }

  function adoptScan(result: ScanResult, preview: ScanPreview): void {
    scanResult = result;
    scanPreview = preview;
    activeLineIndex = null;
    photoOpen = false;
    if (result.parsed.invoiceDate) invoiceDate = result.parsed.invoiceDate;
    else if (!resuming) {
      // A date the host prefilled would pass for the one of this invoice.
      invoiceDate = '';
      if (!dueDatePinned) paymentDueDate = '';
    }
    if (result.parsed.paymentDueDate) {
      // The invoice states its own Zahlungsziel — pin it against the default.
      paymentDueDate = result.parsed.paymentDueDate;
      dueDatePinned = true;
    }
    if (result.parsed.invoiceNumber) invoiceNumber = result.parsed.invoiceNumber;
    if (result.parsed.providerName) providerName = result.parsed.providerName;
    providerType = result.providerType;
    adoptRows(toReviewPositions(result), result.parsed.printedTotal);
    unreadFields = missingHeaderFields(result);
    headerOpen = unreadFields.length > 0;
  }

  // Teardown the OCR worker when the component unmounts (no-op in edit mode since
  // the scanner is never initialised there).
  onDestroy(disposeScanOcr);

  // ---------------------------------------------------------------------------
  // Re-validate positions
  // ---------------------------------------------------------------------------

  let revalidateError = $state<string | null>(null);

  /**
   * Back to the Leistungsbereich the fee schedule or the Art gives. A category the user
   * picked is pinned (`benefit_category_overridden`), so the re-validation leaves it alone.
   */
  async function resetBenefitCategory(i: number) {
    const pos = positions[i];
    if (!pos) return;
    pos.benefit_category_overridden = false;
    if (isNonScheduleCategory(pos.goae_category)) {
      // Auslagen-Sammelpositionen have no fee-table lookup — derived by the parent app.
      pos.benefit_category = null;
      return;
    }
    const entry = await lookupFeeEntry(pos.goae_category, pos.goae_number);
    pos.benefit_category =
      entry?.benefitCategory ?? defaultBenefitCategoryForProvider(providerType);
  }

  async function revalidatePositions() {
    if (positions.length === 0) return;
    revalidateError = null;
    try {
      const schedules = new Set(
        positions
          .filter((p) => !isNonScheduleCategory(p.goae_category))
          .map((p) => categoryToSchedule(p.goae_category)),
      );
      const feeTables = new Map(
        await Promise.all(
          [...schedules].map(
            async (s) =>
              [s, { table: await loadFeeTable(s), index: await loadFeeIndex(s) }] as const,
          ),
        ),
      );

      // Rows without a Ziffer/Steigerungsfaktor to validate against a fee table:
      // a non-fee-schedule category, chosen by the user or, for §10
      // Auslagenersatz, auto-detected from the description (upgrade-only, a
      // manual choice is never reverted).
      const nonSchedule = positions.map(
        (pos) =>
          isNonScheduleCategory(pos.goae_category) || isAuslagenersatzDescription(pos.description),
      );

      // The looked-up ParsedPosition (indexed by row) for the whole-invoice
      // constraint check that follows — non-fee-schedule rows (Auslagenersatz,
      // Arznei-/Hilfsmittel) have no Ziffer to check and are left as a hole
      // (skipped by validatePositions).
      const parsedByIndex: ParsedPosition[] = [];

      positions.forEach((pos, i) => {
        if (nonSchedule[i]) return;
        const schedule = categoryToSchedule(pos.goae_category);
        const { table, index } = feeTables.get(schedule)!;
        const raw: RawPosition = {
          ziffer: pos.goae_number,
          quantity: pos.quantity,
          multiplier: pos.multiplier,
          chargedAmount: pos.charged_amount,
          raw: pos.goae_number,
          treatmentDate: pos.treatment_date || null,
          detectedSchedule: null,
        };
        parsedByIndex[i] = lookupPosition(raw, table, index);
      });

      // Whole-invoice constraint check (excludes/requires/componentOf/…), rolled
      // into each affected ParsedPosition's isValid/flags by validatePositions —
      // the same channel the §5 per-position checks below use, so a violation
      // persists via is_valid/flag_reason without a separate storage path.
      const { positions: validated } = validatePositions(parsedByIndex, feeTables);

      positions = positions.map((pos, i) => {
        if (nonSchedule[i]) {
          return {
            ...pos,
            // Keep an explicit non-fee-schedule category; description-detected §10
            // rows (no explicit category yet) are upgraded to Auslagenersatz.
            goae_category: isNonScheduleCategory(pos.goae_category)
              ? pos.goae_category
              : ('Auslagenersatz' as GoaeCategory),
            is_valid: true,
            flag_reason: null,
            // Non-fee-schedule rows have no schedule-derivable category; leave it for
            // the consuming app to derive (deriveAuslagenBenefitCategory) unless the
            // user pinned one via the Leistungsbereich picker.
            benefit_category: pos.benefit_category_overridden ? pos.benefit_category : null,
          };
        }
        const result = validated[i];
        if (!result) return pos;
        return {
          ...pos,
          // Supplement description from fee table if currently empty.
          description: pos.description || result.description || '',
          // Always take base_amount from the table when the Ziffer is known.
          base_amount: result.baseAmount ?? pos.base_amount,
          is_valid: result.isValid,
          flag_reason: flagReasonOf(result),
          // Seed the Leistungsbereich from the fee table, falling back to the
          // whole-invoice default from the provider type — unless the user pinned it
          // via the picker (benefit_category_overridden), in which case it is kept.
          // Drives the consuming app's tariff-based reimbursement.
          benefit_category: pos.benefit_category_overridden
            ? pos.benefit_category
            : ((result.benefitCategory as BenefitCategory | null) ??
              defaultBenefitCategoryForProvider(providerType)),
        };
      });

      positions = inheritTreatmentDates(positions);
    } catch (e) {
      revalidateError = e instanceof Error ? e.message : 'Neuprüfung fehlgeschlagen.';
    }
  }

  /**
   * Fields that feed `revalidatePositions()`'s lookups: Kategorie (which fee
   * table/schedule applies), Ziffer (the lookup key), Faktor (checked against
   * the §5 limit), Anzahl (the maxFrequency/maxAmount sums scale with it) and
   * Betrag (checked against Basis × Faktor × Anzahl), plus `providerType` (the
   * whole-invoice default that seeds a non-overridden `benefit_category` when the
   * fee table has none). `null` when there are no positions. None of these fields are ever written by `revalidatePositions()`
   * itself — it only writes description/base_amount/is_valid/flag_reason/
   * benefit_category (and treatment_date when empty) — so re-running it can't
   * change this key and retrigger itself. Deliberately a memoized string (not e.g. `positions`
   * itself read directly in the effect below): each `revalidatePositions()` run
   * reassigns `positions` to new array references several times even when every
   * tracked field is unchanged, and `$effect` only skips re-running when the
   * value it reads is unchanged — a derived string compares by value, a `$state`
   * array reference never does.
   */
  const revalidationKey = $derived(
    positions.length === 0
      ? null
      : `${providerType}#` +
          positions
            .map((p) =>
              [
                p.goae_category ?? '',
                p.goae_number,
                p.multiplier,
                p.quantity,
                p.charged_amount,
              ].join('|'),
            )
            .join(';'),
  );

  let revalidateTimer: ReturnType<typeof setTimeout> | undefined;

  // Validation is a pure, in-memory lookup against already-loaded fee tables —
  // fast enough to run on every relevant change instead of behind a button;
  // debounced only to collapse a burst of keystrokes (e.g. typing a Faktor)
  // into a single run.
  $effect(() => {
    if (revalidationKey === null) return;
    clearTimeout(revalidateTimer);
    revalidateTimer = setTimeout(() => void revalidatePositions(), 400);
  });
  onDestroy(() => clearTimeout(revalidateTimer));

  // ---------------------------------------------------------------------------
  // Re-parse positions from stored raw OCR (edit mode, status 'neu' only)
  // ---------------------------------------------------------------------------

  const canReparseFromOcr = $derived(mode === 'edit' && reparseOcrRaw !== null);

  let reparsing = $state(false);
  let reparseError = $state<string | null>(null);

  async function reparseFromRawOcr() {
    const rawOcr = reparseOcrRaw;
    if (!rawOcr) return;
    reparsing = true;
    reparseError = null;
    try {
      const tables = await Promise.all(SUPPORTED_INVOICE_SCHEDULES.map(loadFeeTable));
      const parsed = parseInvoice(rawOcr, tables, {});
      adoptRows(
        parsed.positions.map((p) => parsedPositionToRow(p, { confidence: 1, lineIndex: null })),
        parsed.printedTotal,
      );
    } catch (e) {
      reparseError = e instanceof Error ? e.message : 'Neu einlesen fehlgeschlagen.';
    } finally {
      reparsing = false;
    }
  }

  /** With room to spare there is no reason to hide the passing positions. */
  function hasRoom(): boolean {
    return globalThis.matchMedia?.('(min-width: 640px)').matches ?? false;
  }
</script>

{#snippet headerFields()}
  <div class="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-4">
    <div class="space-y-1.5">
      <Label for="field-total">
        Rechnungsbetrag (€) <span class="text-destructive">*</span>
      </Label>
      <Input
        id="field-total"
        type="number"
        inputmode="decimal"
        bind:value={totalAmount}
        oninput={() => (totalStated = true)}
        onfocus={selectZero}
        min="0"
        step="0.01"
        required
        {disabled}
        class="h-11"
      />
      {#if positions.length > 0}
        <p class="text-xs text-muted-foreground">
          {totalPinned ? 'Laut Rechnung' : 'Summe der Positionen'}
        </p>
      {/if}
    </div>
    <div class="space-y-1.5">
      <Label for="field-provider">
        Praxis <span class="text-destructive">*</span>
      </Label>
      <Input
        bind:ref={providerInput}
        id="field-provider"
        type="text"
        bind:value={providerName}
        required
        {disabled}
        class="h-11"
      />
      {@render providerHint?.(true)}
    </div>
    <div class="space-y-1.5">
      <Label for="field-type">Art</Label>
      <Select
        type="single"
        value={providerType}
        onValueChange={(v: string) => {
          if (v) providerType = v as ProviderType;
        }}
        {disabled}
        items={providerTypeValues.map((t) => ({ value: t, label: providerTypeLabel(t) }))}
      >
        <SelectTrigger id="field-type" class="w-full data-[size=default]:h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {#each providerTypeValues as t (t)}
            <SelectItem value={t} label={providerTypeLabel(t)} />
          {/each}
        </SelectContent>
      </Select>
    </div>
    <div class="space-y-1.5">
      <Label for="field-date">
        Rechnungsdatum <span class="text-destructive">*</span>
      </Label>
      <Input
        id="field-date"
        type="date"
        bind:value={invoiceDate}
        required
        {disabled}
        class="h-11"
      />
    </div>
    {#if hasScan || mode === 'edit'}{@render optionalFields()}{/if}
  </div>
{/snippet}

{#snippet optionalFields()}
  <div class="space-y-1.5">
    <Label for="field-number">Rechnungsnummer</Label>
    <Input
      id="field-number"
      type="text"
      bind:value={invoiceNumber}
      placeholder="optional"
      autocapitalize="none"
      autocorrect="off"
      spellcheck="false"
      {disabled}
      class="h-11"
    />
  </div>
  <!-- Zahlungsziel (issue #288) -->
  <div class="space-y-1.5">
    <Label for="field-due-date">Zahlungsziel</Label>
    <Input
      id="field-due-date"
      type="date"
      bind:value={paymentDueDate}
      oninput={() => (dueDatePinned = true)}
      {disabled}
      class="h-11"
    />
    <p class="text-xs text-muted-foreground">
      {dueDatePinned ? 'Laut Rechnung' : `Standard: ${paymentTermDays} Tage nach Rechnungsdatum`}
    </p>
  </div>
{/snippet}

{#snippet header()}
  {#if hasScan && !headerOpen}
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0 space-y-1">
        <p class="text-lg font-semibold break-words">{providerName}</p>
        <p class="text-3xl font-bold tracking-tight tabular-nums">{formatEur(totalAmount)}</p>
        <p class="text-sm text-muted-foreground">{headerLine}</p>
        {@render providerHint?.(false)}
      </div>
      <Button
        bind:ref={headerPencil}
        type="button"
        variant="ghost"
        size="icon"
        class="size-11 shrink-0 text-muted-foreground"
        aria-label="Rechnungsangaben ändern"
        onclick={() => void setHeaderOpen(true)}
        {disabled}
      >
        <PencilIcon class="size-5" />
      </Button>
    </div>
  {:else}
    <section class="flex flex-col gap-4" aria-labelledby="header-heading">
      <div class="flex min-h-11 items-center justify-between gap-2">
        <h2
          bind:this={headerHeading}
          id="header-heading"
          tabindex="-1"
          class="text-lg font-semibold outline-none"
        >
          Rechnung
        </h2>
        {#if hasScan && headerComplete}
          <Button
            type="button"
            variant="outline"
            class="h-11 px-4"
            onclick={() => void setHeaderOpen(false)}
          >
            Fertig
          </Button>
        {/if}
      </div>
      {#if unreadFields.length > 0}
        <p class="flex items-start gap-2 text-sm">
          <TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-warning" />
          Nicht erkannt: {unreadFields.join(', ')}. Bitte ergänzen.
        </p>
      {/if}
      {@render headerFields()}
      {#if !hasScan && mode === 'create'}
        <Collapsible class="border-y border-border">
          <CollapsibleTrigger
            class="group flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-medium"
          >
            Rechnungsnummer und Zahlungsziel
            <ChevronDownIcon
              class="size-5 transition-transform group-data-[state=open]:rotate-180"
            />
          </CollapsibleTrigger>
          <CollapsibleContent
            class="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-4 pt-1 pb-4"
          >
            {@render optionalFields()}
          </CollapsibleContent>
        </Collapsible>
      {/if}
    </section>
  {/if}
{/snippet}

{#snippet captureButton(label: string)}
  <Button
    type="button"
    variant="outline"
    class="h-11 px-4"
    onclick={() => (step = 'capture')}
    {disabled}
  >
    <ScanIcon class="size-4" />
    {label}
  </Button>
{/snippet}

{#if step === 'capture'}
  <OCRScanner
    {onScanned}
    onSkip={() => void showReview()}
    {resuming}
    {openCamera}
    {leaveHref}
    {autoFile}
    {notice}
  />
{:else}
  <!-- Three blocks: form, page, footer. Below each other on a phone; with room, the page
  stands beside the other two, so the user can compare without scrolling. -->
  <div class="@container">
    <div
      class={cn(
        'grid gap-8',
        hasPreview && '@3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @3xl:grid-rows-[auto_1fr]',
      )}
    >
      <div class={cn('flex min-w-0 flex-col gap-6', hasPreview && '@3xl:col-start-2')}>
        {#if summary}
          <div class="flex items-start gap-3">
            {#if summary.ok}
              <CheckIcon class="mt-0.5 size-6 shrink-0 rounded-full bg-success p-1 text-white" />
            {:else}
              <TriangleAlertIcon class="mt-0.5 size-6 shrink-0 text-warning" />
            {/if}
            <div class="space-y-1">
              <h2
                bind:this={reviewStart}
                tabindex="-1"
                class="text-xl font-bold tracking-tight outline-none"
              >
                {summary.title}
              </h2>
              {#if summary.text}<p class="text-muted-foreground">{summary.text}</p>{/if}
            </div>
          </div>
        {:else if mode === 'create'}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2
              bind:this={reviewStart}
              tabindex="-1"
              class="text-xl font-bold tracking-tight outline-none"
            >
              Von Hand eintragen
            </h2>
            {@render captureButton('Rechnung aufnehmen')}
          </div>
        {/if}

        {@render beforeHeader?.()}
        {@render header()}

        {#if totalGap !== 0}
          <Alert class="border-warning/60 text-warning">
            <TriangleAlertIcon />
            <AlertDescription class="flex flex-col items-start gap-2">
              <div>
                <span class="font-medium text-foreground">
                  {totalGap > 0
                    ? `Es fehlen ${formatEur(totalGap)}.`
                    : `Die Positionen ergeben ${formatEur(-totalGap)} zu viel.`}
                </span>
                Summe der Positionen: {formatEur(positionSum)}, Rechnungsbetrag: {formatEur(
                  totalAmount,
                )}.
                {totalGap > 0
                  ? 'Vielleicht wurde eine Zeile nicht erkannt oder ein Betrag falsch gelesen.'
                  : 'Vielleicht ist ein Betrag falsch gelesen, eine Zeile doppelt oder ein Abzug nicht erfasst.'}
              </div>
              <Button
                type="button"
                variant="outline"
                class="h-11 text-foreground"
                onclick={adoptPositionSum}
                {disabled}
              >
                Summe übernehmen
              </Button>
            </AlertDescription>
          </Alert>
        {/if}

        {#each [reparseError, revalidateError].filter((e) => e !== null) as error (error)}
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        {/each}

        <!-- Remounted per scan, so that it starts folded or open as the new scan needs. -->
        {#key scanResult}
          <ReviewPositions
            bind:positions
            initiallyOpen={!hasScan || lowConfidence || hasRoom()}
            {disabled}
            {showBenefitCategory}
            {readTextOf}
            onAmountChange={recalcTotal}
            onResetBenefitCategory={(index) => void resetBenefitCategory(index)}
            onPoint={(position) => (activeLineIndex = position.line_index ?? null)}
            onShowInPhoto={hasPageImage ? (position) => void showInPhoto(position) : undefined}
          >
            {#snippet actions()}
              {#if canReparseFromOcr}
                <Button
                  type="button"
                  variant="outline"
                  class="h-11"
                  onclick={reparseFromRawOcr}
                  disabled={reparsing || disabled}
                >
                  <RefreshCcwIcon class="size-4" />
                  {reparsing ? 'Wird eingelesen …' : 'Positionen neu einlesen'}
                </Button>
              {/if}
            {/snippet}
          </ReviewPositions>
        {/key}
      </div>

      {#if hasPreview && scanPreview}
        <!-- The page next to the parsed result, so a suspect Ziffer or Betrag can be
        checked against the paper it came from. For a PDF read from its text layer there
        is no page image, and the label says so rather than claiming a picture (#362). -->
        <div
          bind:this={photo}
          class="min-w-0 scroll-mt-16 space-y-3 @3xl:col-start-1 @3xl:row-span-2 @3xl:row-start-1"
        >
          <button
            type="button"
            aria-expanded={photoOpen}
            aria-controls="scan-preview"
            class="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border border-border px-4 text-left font-medium hover:bg-muted/50 @3xl:hidden"
            onclick={() => (photoOpen = !photoOpen)}
          >
            {photoLabel}
            <ChevronDownIcon
              class={cn(
                'size-5 text-muted-foreground transition-transform',
                photoOpen && 'rotate-180',
              )}
            />
          </button>
          <div id="scan-preview" class={cn('space-y-2', !photoOpen && 'hidden @3xl:block')}>
            <InvoicePagePreview
              preview={scanPreview}
              {activeLineIndex}
              onLineSelect={(index) => (activeLineIndex = index)}
            />
            <p class="text-muted-foreground text-xs">
              {hasPageImage
                ? 'Nur zur Prüfung: das Bild bleibt auf diesem Gerät und wird beim Speichern verworfen.'
                : 'Nur zur Prüfung: der Text wurde direkt aus dem PDF gelesen und verlässt dieses Gerät nicht.'}
            </p>
          </div>
          {@render captureButton('Neu aufnehmen')}
        </div>
      {/if}

      {#if footer}
        <div class={cn('min-w-0', hasPreview && '@3xl:col-start-2')}>{@render footer()}</div>
      {/if}
    </div>
  </div>
{/if}

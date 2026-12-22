<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  InvoiceReview (issue #169, extracted from apps/frontend's InvoiceForm.svelte):
  the reusable, backend-free "review a scanned/edited invoice" view shared by the
  main app and the GOÄ-Wächter demo (issue #166).

  It owns the OCR scan section, a reduced Rechnungskopf (Rechnungsdatum,
  Rechnungsnummer, Leistungserbringer, Art, Rechnungsbetrag — deliberately NO
  versicherte Person and NO Notizen), and the GOÄ/GOZ position table with §5
  Steigerungsfaktor hints/warnings (`is_valid`/`flag_reason`). Positions are
  re-validated automatically (debounced) whenever Kategorie, Ziffer, Faktor or
  Anzahl changes. An info icon opens the fee-schedule entry dialog.

  Positions can be minimized to their title bar (issue #207): after a scan or
  re-parse, positions found clear (`is_valid === true`) collapse automatically
  while auffällige/unvalidated ones stay open; each card also has its own
  toggle, plus "Alle einklappen"/"Alle ausklappen" above the list.

  It carries NO `eligible_amount`/Erstattungsspalte: reimbursement is
  tariff-dependent and computed by the consuming app around this component (see
  apps/frontend InvoiceForm + erstattungs-engine.ts). `benefit_category` is seeded
  per row from the fee-table lookup (falling back to the provider default) and
  surfaced so the parent can run that computation without repeating the lookup.
  With `showBenefitCategory`, a per-position Leistungsbereich picker lets the user
  override it (pinned via `benefit_category_overridden`) — for every category
  including the non-fee-schedule ones, since the Leistungsbereich alone decides the
  reimbursement; the tariff-agnostic GOÄ-Wächter demo leaves it off.

  All state the parent needs to save is exposed via `bind:` props.
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    BENEFIT_CATEGORY_LABELS,
    benefitCategoryValues,
    defaultBenefitCategoryForProvider,
    defaultPaymentDueDate,
    DEFAULT_PAYMENT_TERM_DAYS,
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
    disposeScanOcr,
    toReviewPositions,
    type ScanResult,
  } from '../ocr';
  import { SUPPORTED_INVOICE_SCHEDULES, loadFeeTable } from '../data/fee-tables';
  import {
    buildIndex,
    isAuslagenersatzDescription,
    lookupPosition,
    normalizeZiffer,
    parseInvoice,
    validatePositions,
    type ParsedPosition,
    type RawPosition,
  } from '../utils/goae-parser';
  import { amountMatchesFee, calculateAmount } from '../utils/charged-amount';
  import type { FeeEntry, FeeScheduleId } from '../data/fee-schedule';
  import type { ReviewPositionRow } from './invoice-review-types';
  import InvoicePagePreview from './InvoicePagePreview.svelte';
  import { isImagePagePreview, type ScanPreview } from '../ocr/preview';
  import OCRScanner from './OCRScanner.svelte';
  import { Button } from '@selbstbehalt/ui/button';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import { Card, CardContent, CardHeader } from '@selbstbehalt/ui/card';
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
  } from '@selbstbehalt/ui/select';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { DialogRoot, DialogContent, DialogHeader, DialogTitle } from '@selbstbehalt/ui/dialog';
  import { Collapsible, CollapsibleContent } from '@selbstbehalt/ui/collapsible';
  import InfoIcon from '@lucide/svelte/icons/info';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import RefreshCcwIcon from '@lucide/svelte/icons/refresh-ccw';
  import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
  import ChevronsDownUpIcon from '@lucide/svelte/icons/chevrons-down-up';
  import ChevronsUpDownIcon from '@lucide/svelte/icons/chevrons-up-down';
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

  /** Display label override for `goae_category` options; falls back to the raw value. */
  const GOAE_CATEGORY_LABELS: Partial<Record<GoaeCategory, string>> = {
    Auslagenersatz: 'Auslagenersatz (§10 GOÄ)',
    'Material-/Laborkosten': 'Material-/Laborkosten (§9 GOZ)',
  };

  /**
   * Categories offered by the per-position Kategorie picker. GOT (veterinary)
   * is deliberately excluded here — issues #183/#224 — pending a separate
   * vet-invoice app; the shared schema/DB column still accept it unchanged.
   * The non-fee-schedule categories (Auslagenersatz, Arznei-/Hilfsmittel,
   * Material-/Laborkosten) have no Ziffer/Faktor and are billed as Anzahl × Basis.
   */
  const SELECTABLE_GOAE_CATEGORIES: GoaeCategory[] = [
    ...SUPPORTED_INVOICE_SCHEDULES,
    'Auslagenersatz',
    'Arznei-/Hilfsmittel',
    'Material-/Laborkosten',
  ];

  /**
   * A row's own category is always included in its options, even when it's
   * not generally offered (e.g. `GOT` on a position saved before GOT was
   * excluded here) — otherwise the Select shows a blank trigger for that
   * value and picking any option would silently rewrite it.
   */
  function categoryOptionsFor(current: GoaeCategory | null): GoaeCategory[] {
    return current && !SELECTABLE_GOAE_CATEGORIES.includes(current)
      ? [...SELECTABLE_GOAE_CATEGORIES, current]
      : SELECTABLE_GOAE_CATEGORIES;
  }

  // ---------------------------------------------------------------------------
  // Positions add/remove
  // ---------------------------------------------------------------------------

  function addPosition() {
    positions = [
      ...positions,
      {
        goae_number: '',
        goae_category: 'GOÄ' as GoaeCategory,
        quantity: 1,
        treatment_date: '',
        description: '',
        multiplier: 2.3,
        base_amount: 0,
        charged_amount: 0,
        is_valid: null,
        flag_reason: null,
        confidence: 1,
        benefit_category: null,
      },
    ];
    open = [...open, true];
  }

  function removePosition(i: number) {
    positions = positions.filter((_, idx) => idx !== i);
    open = open.filter((_, idx) => idx !== i);
    recalcTotal();
  }

  // ---------------------------------------------------------------------------
  // Minimize/maximize per position (issue #207): a position card can be
  // collapsed to its title bar (number + amount). Purely local UI state, kept
  // index-aligned with `positions` — never part of `ReviewPositionRow`/the
  // saved data. After a fresh OCR scan or re-parse, positions found "clear"
  // (`is_valid === true`) start collapsed; auffällige/unvalidated ones stay
  // open so they draw attention.
  // ---------------------------------------------------------------------------

  let open = $state<boolean[]>(positions.map(() => true));

  function collapseAll() {
    open = positions.map(() => false);
  }

  function expandAll() {
    open = positions.map(() => true);
  }

  // ---------------------------------------------------------------------------
  // OCR (create mode only)
  // ---------------------------------------------------------------------------

  // Own copy of `sharedFile` (issue #158): cleared once consumed so a later
  // manual scan/upload starts fresh instead of re-auto-scanning the same
  // shared PDF.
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

  const hasScan = $derived(scanResult !== null);
  const hasPreview = $derived((scanPreview?.pages.length ?? 0) > 0);
  /**
   * Whether any previewed page actually carries pixels. A PDF read from its text
   * layer has pages but no images (#278), so the copy around the preview must not
   * promise a picture that isn't there (#362).
   */
  const hasPageImage = $derived(scanPreview?.pages.some(isImagePagePreview) ?? false);
  const lowConfidence = $derived(
    scanResult !== null && scanResult.meanConfidence < DEFAULT_CONFIDENCE_THRESHOLD,
  );
  const flaggedCount = $derived(positions.filter((p) => p.is_valid === false).length);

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

  function sumOfPositions(): number {
    return roundCents(positions.reduce((s, p) => s + (p.charged_amount || 0), 0));
  }

  /** Takes over the total of freshly read positions: the printed one, else their sum. */
  function applyReadTotal(printedTotal: number | null) {
    totalStated = printedTotal !== null;
    if (printedTotal !== null) totalAmount = printedTotal;
    else if (positions.length > 0) totalAmount = positionSum;
  }

  function adoptPositionSum() {
    totalStated = false;
    recalcTotal();
  }

  function onScanned(result: ScanResult, preview: ScanPreview): void {
    scanResult = result;
    scanPreview = preview;
    activeLineIndex = null;
    autoFile = null;
    if (result.parsed.invoiceDate) invoiceDate = result.parsed.invoiceDate;
    if (result.parsed.paymentDueDate) {
      // The invoice states its own Zahlungsziel — pin it against the default.
      paymentDueDate = result.parsed.paymentDueDate;
      dueDatePinned = true;
    }
    if (result.parsed.invoiceNumber) invoiceNumber = result.parsed.invoiceNumber;
    if (result.parsed.providerName) providerName = result.parsed.providerName;
    providerType = result.providerType;
    positions = toReviewPositions(result).map((p) => ({
      goae_number: p.goaeNumber,
      goae_category: p.goaeCategory,
      quantity: p.quantity,
      treatment_date: p.treatmentDate ?? '',
      description: p.description ?? '',
      multiplier: p.multiplier,
      base_amount: p.baseAmount,
      charged_amount: p.chargedAmount,
      is_valid: p.isValid,
      flag_reason: p.flagReason,
      confidence: p.confidence,
      line_index: p.lineIndex,
      benefit_category: null,
    }));
    open = positions.map((p) => p.is_valid !== true);
    applyReadTotal(result.parsed.printedTotal);
  }

  // Teardown the OCR worker when the component unmounts (no-op in edit mode since
  // the scanner is never initialised there).
  onDestroy(disposeScanOcr);

  // ---------------------------------------------------------------------------
  // Re-validate positions
  // ---------------------------------------------------------------------------

  let revalidating = $state(false);
  let revalidateError = $state<string | null>(null);

  function categoryToSchedule(cat: GoaeCategory | null): FeeScheduleId {
    if (cat === 'GOZ') return 'GOZ';
    if (cat === 'GOT') return 'GOT';
    return 'GOÄ';
  }

  // ---------------------------------------------------------------------------
  // Live recalculation (Faktor/Anzahl/Basis → Betrag → Rechnungsbetrag, unless
  // that is pinned; Ziffer/Kategorie → Basis) — the debounced auto-revalidation
  // effect further below remains responsible for full re-validation
  // (is_valid/flag_reason) against the fee tables.
  // ---------------------------------------------------------------------------

  function recalcTotal() {
    if (totalPinned) return;
    totalStated = false;
    totalAmount = positionSum;
  }

  function recalcChargedAmount(i: number) {
    const pos = positions[i];
    if (!pos) return;
    // Non-fee-schedule categories (Auslagenersatz, Arznei-/Hilfsmittel): Anzahl × Basis
    // (no Steigerungsfaktor). GOÄ/GOZ/GOT: Basis × Faktor × Anzahl.
    pos.charged_amount = calculatedAmountOf(pos);
    recalcTotal();
  }

  function calculatedAmountOf(pos: ReviewPositionRow): number {
    const multiplier = isNonScheduleCategory(pos.goae_category) ? 1 : pos.multiplier || 0;
    return calculateAmount(pos.base_amount || 0, multiplier, pos.quantity || 0);
  }

  /** Whether the row's Betrag deviates from Basis × Faktor × Anzahl (§8.3). */
  function hasAmountMismatch(pos: ReviewPositionRow): boolean {
    return (
      !isNonScheduleCategory(pos.goae_category) &&
      !amountMatchesFee({
        baseAmount: pos.base_amount,
        multiplier: pos.multiplier,
        quantity: pos.quantity,
        chargedAmount: pos.charged_amount,
      })
    );
  }

  async function recalcBaseAmount(i: number) {
    const pos = positions[i];
    if (!pos || isNonScheduleCategory(pos.goae_category) || !pos.goae_number.trim()) return;
    const schedule = categoryToSchedule(pos.goae_category);
    const table = await loadFeeTable(schedule);
    const index = buildIndex(table);
    const entry = index.get(normalizeZiffer(pos.goae_number));
    if (entry?.baseAmount == null) return;
    pos.base_amount = entry.baseAmount;
    recalcChargedAmount(i);
  }

  // ---------------------------------------------------------------------------
  // Per-position Leistungsbereich (benefit_category) override (shown only when
  // `showBenefitCategory`). Picking a category pins it (benefit_category_overridden)
  // so the auto-revalidation no longer re-seeds it from the fee table; "Automatisch"
  // clears the pin and re-derives the schedule/provider default.
  // ---------------------------------------------------------------------------

  function setBenefitCategory(i: number, category: BenefitCategory) {
    const pos = positions[i];
    if (!pos) return;
    pos.benefit_category = category;
    pos.benefit_category_overridden = true;
  }

  async function resetBenefitCategory(i: number) {
    const pos = positions[i];
    if (!pos) return;
    pos.benefit_category_overridden = false;
    if (isNonScheduleCategory(pos.goae_category)) {
      // Auslagen-Sammelpositionen have no fee-table lookup — derived by the parent app.
      pos.benefit_category = null;
      return;
    }
    const schedule = categoryToSchedule(pos.goae_category);
    const table = await loadFeeTable(schedule);
    const entry = buildIndex(table).get(normalizeZiffer(pos.goae_number));
    pos.benefit_category =
      entry?.benefitCategory ?? defaultBenefitCategoryForProvider(providerType);
  }

  async function revalidatePositions() {
    if (positions.length === 0) return;
    revalidating = true;
    revalidateError = null;
    try {
      const schedules = new Set(
        positions
          .filter((p) => !isNonScheduleCategory(p.goae_category))
          .map((p) => categoryToSchedule(p.goae_category)),
      );
      const tableEntries = await Promise.all(
        [...schedules].map(async (s) => [s, await loadFeeTable(s)] as const),
      );
      const tables = new Map(tableEntries);
      const indexes = new Map([...tables.entries()].map(([s, t]) => [s, buildIndex(t)]));

      // The looked-up ParsedPosition (indexed by row) for the whole-invoice
      // constraint check that follows — non-fee-schedule rows (Auslagenersatz,
      // Arznei-/Hilfsmittel) have no Ziffer to check and are left as a hole
      // (skipped by validatePositions).
      const parsedByIndex: ParsedPosition[] = [];

      positions.forEach((pos, i) => {
        // Non-fee-schedule categories (Auslagenersatz, Arznei-/Hilfsmittel) have no
        // Ziffer/Steigerungsfaktor to validate against a fee table — either chosen by
        // the user or, for §10 Auslagenersatz, auto-detected from the description
        // (upgrade-only, a manual choice is never reverted).
        if (
          isNonScheduleCategory(pos.goae_category) ||
          isAuslagenersatzDescription(pos.description)
        ) {
          return;
        }
        const schedule = categoryToSchedule(pos.goae_category);
        const table = tables.get(schedule)!;
        const index = indexes.get(schedule)!;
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
      const { positions: validated } = validatePositions(parsedByIndex, tables, indexes);

      positions = positions.map((pos, i) => {
        if (
          isNonScheduleCategory(pos.goae_category) ||
          isAuslagenersatzDescription(pos.description)
        ) {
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
          flag_reason: result.flags.length > 0 ? result.flags.map((f) => f.reason).join(' ') : null,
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

      // Propagate treatment_date forward: positions without their own date
      // inherit from the nearest preceding position that has one.
      let lastDate = '';
      positions = positions.map((pos) => {
        if (pos.treatment_date) {
          lastDate = pos.treatment_date;
          return pos;
        }
        return lastDate ? { ...pos, treatment_date: lastDate } : pos;
      });
    } catch (e) {
      revalidateError = e instanceof Error ? e.message : 'Neuprüfung fehlgeschlagen.';
    } finally {
      revalidating = false;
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
      positions = parsed.positions.map((p) => ({
        goae_number: p.ziffer,
        goae_category:
          p.nonScheduleCategory ??
          (isAuslagenersatzDescription(p.description)
            ? 'Auslagenersatz'
            : (p.feeSchedule as GoaeCategory)),
        quantity: p.quantity,
        treatment_date: p.treatmentDate ?? '',
        description: p.description ?? '',
        multiplier: p.multiplier,
        base_amount: p.baseAmount ?? 0,
        charged_amount: p.chargedAmount,
        is_valid: p.isValid,
        flag_reason: p.flags.length > 0 ? p.flags.map((f) => f.reason).join(' ') : null,
        confidence: 1,
        benefit_category: null,
      }));
      open = positions.map((p) => p.is_valid !== true);
      applyReadTotal(parsed.printedTotal);
    } catch (e) {
      reparseError = e instanceof Error ? e.message : 'Neu einlesen fehlgeschlagen.';
    } finally {
      reparsing = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Fee schedule info dialog (Ziffer / Kat. lookup)
  // ---------------------------------------------------------------------------

  type InfoEntry = { ziffer: string; schedule: FeeScheduleId; entry: FeeEntry | null };
  let infoDialogOpen = $state(false);
  let infoEntry = $state<InfoEntry | null>(null);
  let infoLoading = $state(false);

  // Only reachable for fee-schedule categories — the info button is hidden
  // alongside the Ziffer field for non-fee-schedule positions (Auslagenersatz,
  // Arznei-/Hilfsmittel).
  async function openFeeInfo(pos: ReviewPositionRow) {
    if (!pos.goae_number.trim()) return;
    infoLoading = true;
    infoDialogOpen = true;
    infoEntry = null;
    try {
      const schedule = categoryToSchedule(pos.goae_category);
      const table = await loadFeeTable(schedule);
      const index = buildIndex(table);
      const entry = index.get(normalizeZiffer(pos.goae_number)) ?? null;
      infoEntry = { ziffer: pos.goae_number, schedule, entry };
    } finally {
      infoLoading = false;
    }
  }
</script>

<div class="flex flex-col gap-4">
  <!-- OCR section (create mode only): the scanner/dropzone is always visible. -->
  {#if mode === 'create'}
    <div class="flex flex-col gap-3 border-b border-border pb-4">
      {#if hasScan}
        <!-- `text-success` rather than `text-green-600`: the raw palette step
        measures only 3.21:1 on white, below the 4.5:1 WCAG AA threshold for
        14 px text. The token is contrast-tuned and flips for dark mode itself. -->
        <span class="text-success text-sm">✓ Aus Scan übernommen – bitte prüfen</span>
      {/if}
      <OCRScanner {onScanned} {autoFile} />
    </div>

    {#if hasScan && lowConfidence}
      <Alert>
        <AlertDescription>
          Geringe Erkennungsgenauigkeit – bitte alle Felder und Positionen sorgfältig prüfen.
        </AlertDescription>
      </Alert>
    {/if}
    {#if hasScan && flaggedCount > 0}
      <Alert>
        <AlertDescription>
          {flaggedCount}
          {flaggedCount === 1 ? 'Position ist' : 'Positionen sind'} auffällig und markiert.
        </AlertDescription>
      </Alert>
    {/if}
  {/if}

  {#if hasPreview && scanPreview}
    <!-- The scanned page next to the parsed result, so a suspect Ziffer or
    Betrag can be checked against the paper it came from. For a PDF read from its
    text layer there is no page image — the source is the text itself, and the
    heading and footnote say so rather than claiming a picture (#362). -->
    <div class="flex flex-col gap-2">
      <p class="text-muted-foreground text-xs font-semibold tracking-widest uppercase">
        {hasPageImage ? 'Gescannte Vorlage' : 'Rechnungstext aus dem PDF'}
      </p>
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
  {/if}

  <!-- Header fields (reduced Rechnungskopf: no versicherte Person, no Notizen) -->
  <p class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Rechnungskopf</p>
  <div class="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-3">
    <!-- Rechnungsdatum -->
    <div class="space-y-1.5">
      <Label for="field-date">
        Rechnungsdatum <span class="text-destructive">*</span>
      </Label>
      <Input id="field-date" type="date" bind:value={invoiceDate} required {disabled} />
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
      />
      <p class="text-xs text-muted-foreground">
        {dueDatePinned ? 'Laut Rechnung' : `Standard: ${paymentTermDays} Tage nach Rechnungsdatum`}
      </p>
    </div>

    <!-- Rechnungsnummer -->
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
      />
    </div>

    <!-- Leistungserbringer -->
    <div class="space-y-1.5">
      <Label for="field-provider">
        Leistungserbringer <span class="text-destructive">*</span>
      </Label>
      <Input id="field-provider" type="text" bind:value={providerName} required {disabled} />
    </div>

    <!-- Art -->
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
        <SelectTrigger id="field-type" class="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {#each providerTypeValues as t (t)}
            <SelectItem value={t} label={providerTypeLabel(t)} />
          {/each}
        </SelectContent>
      </Select>
    </div>

    <!-- Rechnungsbetrag -->
    <div class="space-y-1.5">
      <Label for="field-total">
        Rechnungsbetrag (€) <span class="text-destructive">*</span>
      </Label>
      <Input
        id="field-total"
        type="number"
        bind:value={totalAmount}
        oninput={() => (totalStated = true)}
        min="0"
        step="0.01"
        required
        {disabled}
      />
      <p class="text-xs text-muted-foreground">
        {totalPinned ? 'Laut Rechnung' : 'Summe der Positionen'}
      </p>
    </div>
  </div>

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
          Summe der Positionen: {formatEur(positionSum)}, Rechnungsbetrag: {formatEur(totalAmount)}.
          {totalGap > 0
            ? 'Vielleicht wurde eine Zeile nicht erkannt oder ein Betrag falsch gelesen.'
            : 'Vielleicht ist ein Betrag falsch gelesen, eine Zeile doppelt oder ein Abzug nicht erfasst.'}
        </div>
        <Button
          type="button"
          variant="outline"
          class="text-foreground"
          onclick={adoptPositionSum}
          {disabled}
        >
          Summe übernehmen
        </Button>
      </AlertDescription>
    </Alert>
  {/if}

  <!-- Positions -->
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        GOÄ/GOZ-Positionen
      </p>
      <div class="flex flex-wrap items-center gap-2">
        {#if canReparseFromOcr}
          <Button
            type="button"
            variant="outline"
            onclick={reparseFromRawOcr}
            disabled={reparsing || disabled}
          >
            <RefreshCcwIcon class="mr-1.5 size-3.5" />
            {reparsing ? 'Wird eingelesen …' : 'Positionen neu einlesen'}
          </Button>
        {/if}
        {#if revalidating}
          <span class="text-xs text-muted-foreground">Wird geprüft …</span>
        {/if}
        {#if positions.length > 0}
          <Button type="button" variant="outline" onclick={collapseAll} {disabled}>
            <ChevronsDownUpIcon class="mr-1.5 size-3.5" />
            Alle einklappen
          </Button>
          <Button type="button" variant="outline" onclick={expandAll} {disabled}>
            <ChevronsUpDownIcon class="mr-1.5 size-3.5" />
            Alle ausklappen
          </Button>
        {/if}
        <Button type="button" variant="default" onclick={addPosition} {disabled}>
          <PlusIcon class="mr-1.5 size-3.5" />
          Position hinzufügen
        </Button>
      </div>
    </div>

    {#if reparseError}
      <Alert variant="destructive">
        <AlertDescription>{reparseError}</AlertDescription>
      </Alert>
    {/if}
    {#if revalidateError}
      <Alert variant="destructive">
        <AlertDescription>{revalidateError}</AlertDescription>
      </Alert>
    {/if}

    {#if positions.length > 0}
      <div class="flex flex-col gap-3">
        {#each positions as pos, i (i)}
          <Collapsible bind:open={open[i]}>
            <!-- Pointing at or focusing a row highlights the OCR line it was
            parsed from in the page preview. `onfocusin` as well as hover so the
            link works for keyboard users: tabbing into any field of the row —
            say the Steigerungsfaktor — lights up its source line. -->
            <Card
              class={cn(pos.is_valid === false && 'bg-warning/10 ring-2 ring-warning/50')}
              onmouseenter={() => (activeLineIndex = pos.line_index ?? null)}
              onfocusin={() => (activeLineIndex = pos.line_index ?? null)}
            >
              <CardHeader
                class="flex flex-row items-center justify-between gap-2 border-b border-border pb-3"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-semibold">Position {i + 1}</span>
                  <span class="text-sm text-muted-foreground tabular-nums">
                    · {formatEur(pos.charged_amount || 0)}
                  </span>
                  {#if pos.is_valid === false}
                    <span
                      class="inline-flex items-center gap-1 rounded-full border border-warning/70 px-2 py-0.5 text-[0.68rem] font-semibold text-warning"
                    >
                      <TriangleAlertIcon class="size-3" />
                      Auffällig
                    </span>
                  {/if}
                </div>
                <div class="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onclick={() => (open[i] = !open[i])}
                    aria-label="Position {i + 1} {open[i] ? 'minimieren' : 'einblenden'}"
                    class="text-muted-foreground hover:text-foreground"
                  >
                    {#if open[i]}
                      <ChevronsDownUpIcon class="size-3.5" />
                    {:else}
                      <ChevronsUpDownIcon class="size-3.5" />
                    {/if}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onclick={() => removePosition(i)}
                    aria-label="Position {i + 1} entfernen"
                    {disabled}
                    class="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                  >
                    ✕
                  </Button>
                </div>
              </CardHeader>
              <CollapsibleContent>
                <CardContent class="flex flex-col gap-3">
                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div class="space-y-1.5">
                      <Label for="pos-{i}-datum">
                        Datum <span class="text-destructive" aria-hidden="true">*</span>
                      </Label>
                      <Input
                        id="pos-{i}-datum"
                        type="date"
                        bind:value={pos.treatment_date}
                        {disabled}
                      />
                    </div>
                    <div class="space-y-1.5">
                      <Label for="pos-{i}-kategorie">Kategorie</Label>
                      <Select
                        type="single"
                        value={pos.goae_category ?? ''}
                        onValueChange={(v: string) => {
                          pos.goae_category = (v || null) as GoaeCategory | null;
                          // Non-fee-schedule: recompute Gesamtbetrag = Anzahl × Basis (Faktor
                          // no longer applies). GOÄ/GOZ: pull Basis from the fee table.
                          if (isNonScheduleCategory(pos.goae_category)) recalcChargedAmount(i);
                          else void recalcBaseAmount(i);
                        }}
                        {disabled}
                        items={categoryOptionsFor(pos.goae_category).map((cat) => ({
                          value: cat,
                          label: GOAE_CATEGORY_LABELS[cat] ?? cat,
                        }))}
                      >
                        <SelectTrigger class="w-full" id="pos-{i}-kategorie">
                          <SelectValue placeholder="Kategorie" />
                        </SelectTrigger>
                        <SelectContent>
                          {#each categoryOptionsFor(pos.goae_category) as cat (cat)}
                            <SelectItem value={cat} label={GOAE_CATEGORY_LABELS[cat] ?? cat} />
                          {/each}
                        </SelectContent>
                      </Select>
                    </div>
                    {#if !isNonScheduleCategory(pos.goae_category)}
                      <div class="space-y-1.5">
                        <Label for="pos-{i}-ziffer">Ziffer</Label>
                        <div class="flex items-center gap-1">
                          <Input
                            id="pos-{i}-ziffer"
                            type="text"
                            bind:value={pos.goae_number}
                            onchange={() => void recalcBaseAmount(i)}
                            placeholder="z.B. 1"
                            autocapitalize="none"
                            autocorrect="off"
                            spellcheck="false"
                            required
                            {disabled}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            class="size-9 shrink-0 text-muted-foreground hover:text-foreground"
                            title="Gebührenverzeichnis-Eintrag anzeigen"
                            disabled={!pos.goae_number.trim() || infoLoading}
                            onclick={() => openFeeInfo(pos)}
                          >
                            <InfoIcon class="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    {/if}
                  </div>
                  {#if showBenefitCategory}
                    <div class="space-y-1.5">
                      <Label for="pos-{i}-leistungsbereich">Leistungsbereich (Erstattung)</Label>
                      <div class="flex items-center gap-1">
                        <Select
                          type="single"
                          value={pos.benefit_category ?? ''}
                          onValueChange={(v: string) => {
                            if (v) setBenefitCategory(i, v as BenefitCategory);
                          }}
                          {disabled}
                          items={benefitCategoryValues.map((c) => ({
                            value: c,
                            label: BENEFIT_CATEGORY_LABELS[c],
                          }))}
                        >
                          <SelectTrigger class="w-full" id="pos-{i}-leistungsbereich">
                            <SelectValue placeholder="automatisch" />
                          </SelectTrigger>
                          <SelectContent>
                            {#each benefitCategoryValues as c (c)}
                              <SelectItem value={c} label={BENEFIT_CATEGORY_LABELS[c]} />
                            {/each}
                          </SelectContent>
                        </Select>
                        {#if pos.benefit_category_overridden}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            class="size-9 shrink-0 text-muted-foreground hover:text-foreground"
                            title="Leistungsbereich automatisch bestimmen"
                            aria-label="Leistungsbereich für Position {i + 1} automatisch bestimmen"
                            {disabled}
                            onclick={() => void resetBenefitCategory(i)}
                          >
                            <RefreshCcwIcon class="size-3.5" />
                          </Button>
                        {/if}
                      </div>
                      {#if !pos.benefit_category_overridden}
                        <p class="text-xs text-muted-foreground">
                          Automatisch aus dem Gebührenverzeichnis bzw. der Rechnungsart bestimmt.
                        </p>
                      {/if}
                    </div>
                  {/if}
                  <div class="space-y-1.5">
                    <Label for="pos-{i}-beschreibung">Beschreibung</Label>
                    <Textarea
                      id="pos-{i}-beschreibung"
                      bind:value={pos.description}
                      placeholder="optional"
                      rows={2}
                      {disabled}
                    />
                  </div>
                  <div
                    class={cn(
                      'grid grid-cols-2 gap-3',
                      isNonScheduleCategory(pos.goae_category)
                        ? 'sm:grid-cols-3'
                        : 'sm:grid-cols-4',
                    )}
                  >
                    {#if !isNonScheduleCategory(pos.goae_category)}
                      <div class="space-y-1.5">
                        <Label for="pos-{i}-faktor">Faktor</Label>
                        <Input
                          id="pos-{i}-faktor"
                          type="number"
                          bind:value={pos.multiplier}
                          oninput={() => recalcChargedAmount(i)}
                          min="0.01"
                          step="0.01"
                          required
                          {disabled}
                          class="text-right"
                        />
                      </div>
                    {/if}
                    <div class="space-y-1.5">
                      <Label for="pos-{i}-anzahl">Anz.</Label>
                      <Input
                        id="pos-{i}-anzahl"
                        type="number"
                        bind:value={pos.quantity}
                        oninput={() => recalcChargedAmount(i)}
                        min="1"
                        step="1"
                        required
                        {disabled}
                        class="text-right"
                      />
                    </div>
                    <div class="space-y-1.5">
                      <Label for="pos-{i}-basis">Basis (€)</Label>
                      <Input
                        id="pos-{i}-basis"
                        type="number"
                        bind:value={pos.base_amount}
                        oninput={() => recalcChargedAmount(i)}
                        min="0"
                        step="0.01"
                        required
                        {disabled}
                        class="text-right"
                      />
                    </div>
                    <div class="space-y-1.5">
                      <Label for="pos-{i}-betrag">
                        {isNonScheduleCategory(pos.goae_category)
                          ? 'Gesamtbetrag (€)'
                          : 'Betrag (€)'}
                      </Label>
                      <Input
                        id="pos-{i}-betrag"
                        type="number"
                        bind:value={pos.charged_amount}
                        oninput={recalcTotal}
                        min="0"
                        step="0.01"
                        required
                        readonly={isNonScheduleCategory(pos.goae_category)}
                        {disabled}
                        class="text-right"
                      />
                    </div>
                  </div>
                  {#if pos.is_valid === false && pos.flag_reason}
                    <div
                      class="flex items-start gap-2 rounded-md border border-warning/60 px-2.5 py-2 text-xs font-medium text-warning"
                    >
                      <TriangleAlertIcon class="size-3.5 shrink-0 translate-y-px" />
                      <span>{pos.flag_reason}</span>
                    </div>
                    {#if hasAmountMismatch(pos)}
                      <Button
                        type="button"
                        variant="outline"
                        class="self-start"
                        onclick={() => recalcChargedAmount(i)}
                        {disabled}
                      >
                        {formatEur(calculatedAmountOf(pos))} übernehmen
                      </Button>
                    {/if}
                  {/if}
                  {#if pos.confidence < DEFAULT_CONFIDENCE_THRESHOLD}
                    <p class="text-xs italic text-muted-foreground">
                      Unsichere Erkennung – bitte prüfen.
                    </p>
                  {/if}
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        {/each}
      </div>
    {:else}
      <p class="text-sm text-muted-foreground">Noch keine Positionen. Positionen sind optional.</p>
    {/if}
  </div>
</div>

<!-- Fee schedule entry info dialog -->
<DialogRoot bind:open={infoDialogOpen}>
  <DialogContent class="max-w-lg">
    <DialogHeader>
      <DialogTitle>
        {#if infoEntry}
          {infoEntry.schedule} {infoEntry.ziffer}
        {:else if infoLoading}
          Wird geladen …
        {:else}
          Gebührenverzeichnis
        {/if}
      </DialogTitle>
    </DialogHeader>
    {#if infoLoading}
      <p class="text-sm text-muted-foreground">Eintrag wird geladen …</p>
    {:else if infoEntry?.entry}
      {@const entry = infoEntry.entry}
      <div class="flex flex-col gap-3 text-sm">
        <p class="font-medium leading-snug">{entry.description}</p>
        {#if entry.notes && entry.notes.length > 0}
          <div
            class="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          >
            <p class="mb-1 font-semibold uppercase tracking-wide text-foreground/60">Hinweise</p>
            {#each entry.notes as note (note)}
              <p>{note}</p>
            {/each}
          </div>
        {/if}
        <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt class="text-muted-foreground">Kategorie</dt>
          <dd>{entry.category}</dd>
          {#if entry.baseAmount != null}
            <dt class="text-muted-foreground">Basis (1,0×)</dt>
            <dd>{formatEur(entry.baseAmount)}</dd>
          {/if}
          <dt class="text-muted-foreground">Max. Faktor</dt>
          <dd>{entry.maxMultiplier ?? '—'}</dd>
        </dl>
      </div>
    {:else if infoEntry}
      <p class="text-sm text-muted-foreground">
        Ziffer <strong>{infoEntry.ziffer}</strong> ist im {infoEntry.schedule}-Verzeichnis nicht
        bekannt.
      </p>
    {/if}
  </DialogContent>
</DialogRoot>

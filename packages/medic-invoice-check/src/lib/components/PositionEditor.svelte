<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One position in a dialog (docs/architecture.md §6.1). What is most often misread comes
  first: Ziffer, Faktor, Anzahl and Betrag; the rest is folded. Changes apply at once, so
  that the check answers while the user types; closing without „Übernehmen" puts the
  position back as it was.

  Rendered only while open; the parent unmounts it through the callbacks.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import {
    BENEFIT_CATEGORY_LABELS,
    benefitCategoryValues,
    formatDecimal,
    formatEur,
    isNonScheduleCategory,
    nonScheduleGoaeCategoryValues,
    splitFlagReasons,
    type BenefitCategory,
    type GoaeCategory,
  } from '@selbstbehalt/shared';
  import {
    SUPPORTED_INVOICE_SCHEDULES,
    categoryToSchedule,
    lookupFeeEntry,
    type FeeEntry,
  } from '@selbstbehalt/fee-rules';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import RefreshCcwIcon from '@lucide/svelte/icons/refresh-ccw';
  import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '@selbstbehalt/ui/button';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '@selbstbehalt/ui/collapsible';
  import {
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogRoot,
    DialogTitle,
  } from '@selbstbehalt/ui/dialog';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
  } from '@selbstbehalt/ui/select';
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import { calculatedAmountOf, hasAmountMismatch, selectZero } from './review-checks';
  import type { ReviewPositionRow } from './invoice-review-types';

  let {
    position = $bindable(),
    isNew,
    readText,
    showBenefitCategory,
    onAmountChange,
    onResetBenefitCategory,
    onApply,
    onDismiss,
    onRemove,
  }: {
    position: ReviewPositionRow;
    /** Just added by the user: everything is open, and closing discards it. */
    isNew: boolean;
    /** The line as it was read from the invoice, to compare with the paper. */
    readText: string | null;
    showBenefitCategory: boolean;
    /** The position's Betrag has changed. */
    onAmountChange: () => void;
    /** Back to the Leistungsbereich the fee schedule or the Art gives. */
    onResetBenefitCategory: () => void;
    onApply: () => void;
    /** Closed without applying; gets the position as it was. */
    onDismiss: (before: ReviewPositionRow) => void;
    onRemove: () => void;
  } = $props();

  const before = untrack(() => $state.snapshot(position));

  /** Display label override for `goae_category` options; falls back to the raw value. */
  const GOAE_CATEGORY_LABELS: Partial<Record<GoaeCategory, string>> = {
    Auslagenersatz: 'Auslagenersatz (§10 GOÄ)',
    'Material-/Laborkosten': 'Material-/Laborkosten (§9 GOZ)',
  };

  /**
   * GOT (veterinary) is deliberately not offered — issues #183/#224 — pending a separate
   * vet-invoice app. A row that already carries it keeps it: otherwise the Select shows a
   * blank trigger and picking any option would silently rewrite it.
   */
  const categoryOptions = $derived.by(() => {
    const offered: GoaeCategory[] = [
      ...SUPPORTED_INVOICE_SCHEDULES,
      ...nonScheduleGoaeCategoryValues,
    ];
    const current = position.goae_category;
    return current && !offered.includes(current) ? [...offered, current] : offered;
  });

  const nonSchedule = $derived(isNonScheduleCategory(position.goae_category));
  /** Not before there is a Ziffer: a position just added is empty, not wrong. */
  const reasons = $derived(
    position.is_valid === false && (nonSchedule || position.goae_number.trim())
      ? splitFlagReasons(position.flag_reason)
      : [],
  );

  /** The official entry of the Ziffer, so that a misread one stands out by its text. */
  let feeEntry = $state.raw<{ key: string; entry: FeeEntry | null } | null>(null);
  const feeKey = $derived(
    nonSchedule || !position.goae_number.trim()
      ? null
      : `${categoryToSchedule(position.goae_category)} ${position.goae_number.trim()}`,
  );

  $effect(() => {
    const key = feeKey;
    if (!key) {
      feeEntry = null;
      return;
    }
    const { goae_category, goae_number } = untrack(() => position);
    void lookupFeeEntry(goae_category, goae_number).then((entry) => {
      if (key === feeKey) feeEntry = { key, entry: entry ?? null };
    });
  });

  function recalcAmount() {
    position.charged_amount = calculatedAmountOf(position);
    onAmountChange();
  }

  /** Takes the Basis from the fee schedule after a change of Ziffer or Kategorie. */
  async function recalcBase() {
    if (nonSchedule || !position.goae_number.trim()) return;
    const entry = await lookupFeeEntry(position.goae_category, position.goae_number);
    if (entry?.baseAmount == null) return;
    position.base_amount = entry.baseAmount;
    recalcAmount();
  }

  function setCategory(value: string) {
    position.goae_category = (value || null) as GoaeCategory | null;
    if (isNonScheduleCategory(position.goae_category)) recalcAmount();
    else void recalcBase();
  }

  function setBenefitCategory(category: BenefitCategory) {
    position.benefit_category = category;
    position.benefit_category_overridden = true;
  }

  let content = $state<HTMLElement | null>(null);
  let firstField = $state<HTMLElement | null>(null);
</script>

{#snippet numberField(
  id: string,
  label: string,
  get: () => number,
  set: (value: number) => void,
  attributes: { min: string; step: string; readonly?: boolean },
)}
  <div class="space-y-1.5">
    <Label for={id}>{label}</Label>
    <Input
      {id}
      type="number"
      inputmode="decimal"
      bind:value={get, set}
      onfocus={selectZero}
      class="h-11"
      {...attributes}
    />
  </div>
{/snippet}

<DialogRoot open onOpenChange={(open) => !open && onDismiss(before)}>
  <!-- Anchored to the top on a phone, where the keyboard covers the lower half. -->
  <DialogContent
    bind:ref={content}
    class="top-2 max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] translate-y-0 gap-5 overflow-y-auto p-5 sm:top-[50%] sm:translate-y-[-50%]"
    onOpenAutoFocus={(event) => {
      // A focused field opens the keyboard over the very text the user came to compare.
      event.preventDefault();
      (isNew ? firstField : content)?.focus();
    }}
  >
    <DialogHeader class="pr-8 text-left">
      <DialogTitle>{isNew ? 'Position hinzufügen' : 'Position ändern'}</DialogTitle>
      <DialogDescription>
        {#if readText}
          Gelesen: <span class="font-mono break-words">{readText}</span>
        {:else}
          Ziffer, Faktor und Betrag wie auf der Rechnung.
        {/if}
      </DialogDescription>
    </DialogHeader>

    <form
      novalidate
      class="flex flex-col gap-4"
      onsubmit={(event) => {
        event.preventDefault();
        onApply();
      }}
    >
      <div class="grid grid-cols-3 gap-3">
        {#if nonSchedule}
          {@render numberField(
            'pos-quantity',
            'Anzahl',
            () => position.quantity,
            (value) => {
              position.quantity = value;
              recalcAmount();
            },
            { min: '1', step: '1' },
          )}
          {@render numberField(
            'pos-base',
            'Einzelpreis (€)',
            () => position.base_amount,
            (value) => {
              position.base_amount = value;
              recalcAmount();
            },
            { min: '0', step: '0.01' },
          )}
          {@render numberField(
            'pos-amount',
            'Gesamt (€)',
            () => position.charged_amount,
            () => {},
            { min: '0', step: '0.01', readonly: true },
          )}
        {:else}
          <div class="space-y-1.5">
            <Label for="pos-ziffer">Ziffer</Label>
            <Input
              id="pos-ziffer"
              bind:ref={firstField}
              type="text"
              bind:value={position.goae_number}
              onchange={() => void recalcBase()}
              placeholder="z. B. 1"
              autocapitalize="none"
              autocorrect="off"
              spellcheck="false"
              class="h-11"
            />
          </div>
          {@render numberField(
            'pos-multiplier',
            'Faktor',
            () => position.multiplier,
            (value) => {
              position.multiplier = value;
              recalcAmount();
            },
            { min: '0.01', step: '0.01' },
          )}
          {@render numberField(
            'pos-quantity',
            'Anzahl',
            () => position.quantity,
            (value) => {
              position.quantity = value;
              recalcAmount();
            },
            { min: '1', step: '1' },
          )}
        {/if}
      </div>

      {#if feeKey && feeEntry?.key === feeKey}
        {@const entry = feeEntry.entry}
        <div class="text-sm text-muted-foreground">
          {#if entry}
            <p>
              <span class="font-medium text-foreground">{feeKey}:</span>
              {entry.description}
            </p>
            <p class="tabular-nums">
              {[
                entry.baseAmount != null && `einfach ${formatEur(entry.baseAmount)}`,
                entry.maxMultiplier != null &&
                  `höchstens ${formatDecimal(entry.maxMultiplier)}-fach`,
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
            {#if entry.notes && entry.notes.length > 0}
              <details class="mt-1">
                <summary class="cursor-pointer">Bestimmungen dazu</summary>
                {#each entry.notes as note (note)}
                  <p class="mt-1">{note}</p>
                {/each}
              </details>
            {/if}
          {:else}
            <p>{feeKey} steht nicht im Gebührenverzeichnis.</p>
          {/if}
        </div>
      {/if}

      {#if !nonSchedule}
        <div class="space-y-1.5">
          {@render numberField(
            'pos-amount',
            'Betrag (€)',
            () => position.charged_amount,
            (value) => {
              position.charged_amount = value;
              onAmountChange();
            },
            { min: '0', step: '0.01' },
          )}
          {#if hasAmountMismatch(position)}
            <Button type="button" variant="outline" class="h-11" onclick={recalcAmount}>
              {formatEur(calculatedAmountOf(position))} übernehmen
            </Button>
          {/if}
        </div>
      {/if}

      {#if reasons.length > 0}
        <div class="flex items-start gap-2 text-sm text-warning" role="status">
          <TriangleAlertIcon class="mt-0.5 size-4 shrink-0" />
          <div class="space-y-1">
            {#each reasons as reason, i (i)}<p>{reason}</p>{/each}
          </div>
        </div>
      {/if}

      <Collapsible open={isNew} class="border-t border-border">
        <CollapsibleTrigger
          class="group flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-medium"
        >
          {showBenefitCategory
            ? 'Datum, Beschreibung, Leistungsbereich'
            : 'Datum, Beschreibung, Kategorie'}
          <ChevronDownIcon class="size-5 transition-transform group-data-[state=open]:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent class="space-y-4 pt-2">
          <div class="space-y-1.5">
            <Label for="pos-category">Kategorie</Label>
            <Select
              type="single"
              value={position.goae_category ?? ''}
              onValueChange={setCategory}
              items={categoryOptions.map((c) => ({
                value: c,
                label: GOAE_CATEGORY_LABELS[c] ?? c,
              }))}
            >
              <SelectTrigger class="w-full data-[size=default]:h-11" id="pos-category">
                <SelectValue placeholder="Kategorie" />
              </SelectTrigger>
              <SelectContent>
                {#each categoryOptions as c (c)}
                  <SelectItem value={c} label={GOAE_CATEGORY_LABELS[c] ?? c} />
                {/each}
              </SelectContent>
            </Select>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label for="pos-date">Behandelt am</Label>
              <Input id="pos-date" type="date" bind:value={position.treatment_date} class="h-11" />
            </div>
            {#if !nonSchedule}
              {@render numberField(
                'pos-base',
                'Einfachsatz (€)',
                () => position.base_amount,
                (value) => {
                  position.base_amount = value;
                  recalcAmount();
                },
                { min: '0', step: '0.01' },
              )}
            {/if}
          </div>
          <div class="space-y-1.5">
            <Label for="pos-description">Beschreibung</Label>
            <Textarea
              id="pos-description"
              bind:value={position.description}
              placeholder="optional"
              rows={2}
            />
          </div>
          {#if showBenefitCategory}
            <div class="space-y-1.5">
              <Label for="pos-benefit">Leistungsbereich (Erstattung)</Label>
              <div class="flex items-center gap-1">
                <Select
                  type="single"
                  value={position.benefit_category ?? ''}
                  onValueChange={(v: string) => v && setBenefitCategory(v as BenefitCategory)}
                  items={benefitCategoryValues.map((c) => ({
                    value: c,
                    label: BENEFIT_CATEGORY_LABELS[c],
                  }))}
                >
                  <SelectTrigger class="w-full data-[size=default]:h-11" id="pos-benefit">
                    <SelectValue placeholder="automatisch" />
                  </SelectTrigger>
                  <SelectContent>
                    {#each benefitCategoryValues as c (c)}
                      <SelectItem value={c} label={BENEFIT_CATEGORY_LABELS[c]} />
                    {/each}
                  </SelectContent>
                </Select>
                {#if position.benefit_category_overridden}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="size-11 shrink-0 text-muted-foreground hover:text-foreground"
                    aria-label="Leistungsbereich automatisch bestimmen"
                    onclick={onResetBenefitCategory}
                  >
                    <RefreshCcwIcon class="size-4" />
                  </Button>
                {/if}
              </div>
              {#if !position.benefit_category_overridden}
                <p class="text-xs text-muted-foreground">
                  Automatisch aus dem Gebührenverzeichnis bzw. der Rechnungsart bestimmt.
                </p>
              {/if}
            </div>
          {/if}
        </CollapsibleContent>
      </Collapsible>

      <div class="flex gap-2">
        {#if !isNew}
          <Button
            type="button"
            variant="ghost"
            class="h-11 text-destructive hover:text-destructive"
            onclick={onRemove}
          >
            Löschen
          </Button>
        {/if}
        <Button type="submit" class="h-11 flex-1 text-base">
          {isNew ? 'Hinzufügen' : 'Übernehmen'}
        </Button>
      </div>
    </form>
  </DialogContent>
</DialogRoot>

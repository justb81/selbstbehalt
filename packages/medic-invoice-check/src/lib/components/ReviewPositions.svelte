<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The positions of the invoice under review (docs/architecture.md §6.1). What needs a look
  stands on top with its reason; everything that passes is one line until it is asked for.
  A position is changed in a dialog ({@link PositionEditor}), so the list stays short.
-->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    formatDecimal,
    formatEur,
    isNonScheduleCategory,
    roundCents,
    splitFlagReasons,
  } from '@selbstbehalt/shared';
  import CheckIcon from '@lucide/svelte/icons/check';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '@selbstbehalt/ui/button';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '@selbstbehalt/ui/collapsible';
  import PositionEditor from './PositionEditor.svelte';
  import {
    calculatedAmountOf,
    hasAmountMismatch,
    isUncertain,
    needsAttention,
  } from './review-checks';
  import type { ReviewPositionRow } from './invoice-review-types';

  let {
    positions = $bindable(),
    initiallyOpen,
    disabled,
    showBenefitCategory,
    readTextOf,
    onAmountChange,
    onResetBenefitCategory,
    onPoint,
    onShowInPhoto,
    actions,
  }: {
    positions: ReviewPositionRow[];
    /** Show the passing positions, too. */
    initiallyOpen: boolean;
    disabled: boolean;
    showBenefitCategory: boolean;
    /** The recognised line behind a position, `null` when there is none. */
    readTextOf: (position: ReviewPositionRow) => string | null;
    /** The sum of the positions has changed. */
    onAmountChange: () => void;
    onResetBenefitCategory: (index: number) => void;
    /** The user points at a position, or at none; its line lights up in the photo. */
    onPoint: (position: ReviewPositionRow) => void;
    /** Brings the photo with the position's line into view; left out without a photo. */
    onShowInPhoto: ((position: ReviewPositionRow) => void) | undefined;
    /** More buttons next to „Position hinzufügen". */
    actions?: Snippet;
  } = $props();

  let open = $state(untrack(() => initiallyOpen));
  let editing = $state<{ index: number; isNew: boolean } | null>(null);
  let heading = $state<HTMLElement | null>(null);

  const rows = $derived(positions.map((position, index) => ({ position, index })));
  const attention = $derived(rows.filter(({ position }) => needsAttention(position)));
  const passing = $derived(rows.filter(({ position }) => !needsAttention(position)));
  const passingSum = $derived(
    roundCents(passing.reduce((sum, { position }) => sum + (position.charged_amount || 0), 0)),
  );
  const passingLabel = $derived.by(() => {
    const n = passing.length;
    if (attention.length === 0) return n === 1 ? '1 Position' : `${n} Positionen`;
    return n === 1 ? '1 weitere Position passt' : `${n} weitere Positionen passen`;
  });

  /** `4,66 € × 2,30 × 2`; without a Faktor and an Anzahl there is nothing to calculate. */
  function calculation(position: ReviewPositionRow): string {
    const factors = [
      !isNonScheduleCategory(position.goae_category) && formatDecimal(position.multiplier),
      position.quantity !== 1 && String(position.quantity),
    ].filter(Boolean);
    return factors.length > 0 ? [formatEur(position.base_amount), ...factors].join(' × ') : '';
  }

  /** What the list calls a position: its Ziffer, or its category where there is none. */
  function nameOf(position: ReviewPositionRow): string {
    if (isNonScheduleCategory(position.goae_category)) return position.goae_category ?? '';
    return position.goae_number.trim() || 'Ohne Ziffer';
  }

  /**
   * The row that was just dealt with may leave the list, so the focus goes to the heading
   * instead of getting lost, without scrolling.
   */
  async function keepFocus() {
    await tick();
    heading?.focus({ preventScroll: true });
  }

  function add() {
    positions.push({
      goae_number: '',
      goae_category: 'GOÄ',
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
    });
    editing = { index: positions.length - 1, isNew: true };
  }

  function edit(index: number) {
    editing = { index, isNew: false };
  }

  /** The user has looked at it, so how well it was read no longer matters. */
  function confirm(index: number) {
    positions[index]!.confidence = 1;
    void keepFocus();
  }

  function apply() {
    if (!editing) return;
    positions[editing.index]!.confidence = 1;
    editing = null;
    void keepFocus();
  }

  function dismiss(before: ReviewPositionRow) {
    if (!editing) return;
    const { index, isNew } = editing;
    editing = null;
    if (isNew) positions.splice(index, 1);
    else positions[index] = before;
    onAmountChange();
  }

  function remove(index: number) {
    editing = null;
    positions.splice(index, 1);
    onAmountChange();
    void keepFocus();
  }

  function takeCalculatedAmount(index: number) {
    const position = positions[index]!;
    position.charged_amount = calculatedAmountOf(position);
    onAmountChange();
    void keepFocus();
  }
</script>

{#snippet line(position: ReviewPositionRow)}
  <span class="min-w-0 flex-1 space-y-0.5">
    <span class="block break-words">
      <span class="font-semibold">{nameOf(position)}</span>
      {position.description}
    </span>
    {#if calculation(position)}
      <span class="block text-sm text-muted-foreground tabular-nums">{calculation(position)}</span>
    {/if}
  </span>
  <span class="shrink-0 font-medium tabular-nums">{formatEur(position.charged_amount || 0)}</span>
{/snippet}

<section class="flex flex-col gap-3" aria-labelledby="positions-heading">
  <h2
    bind:this={heading}
    id="positions-heading"
    tabindex="-1"
    class="text-lg font-semibold outline-none"
  >
    Positionen
  </h2>

  {#if positions.length > 0}
    <div class="overflow-hidden rounded-lg border border-border">
      {#if attention.length > 0}
        <ul>
          {#each attention as { position, index } (index)}
            {@const reasons = splitFlagReasons(position.flag_reason)}
            {@const readText = readTextOf(position)}
            <!-- Pointing at a row or tabbing into it lights up its line in the photo. -->
            <li
              class="space-y-2.5 border-b border-border bg-warning/10 px-4 py-3 last:border-b-0"
              onmouseenter={() => onPoint(position)}
              onfocusin={() => onPoint(position)}
            >
              <div class="flex items-start gap-3">
                <TriangleAlertIcon class="mt-0.5 size-5 shrink-0 text-warning" />
                {@render line(position)}
              </div>
              <div class="space-y-1 pl-8 text-sm">
                {#if position.is_valid === false}
                  {#each reasons as reason, i (i)}<p>{reason}</p>{/each}
                {/if}
                {#if isUncertain(position)}
                  <p>Unsicher gelesen. Bitte mit der Rechnung vergleichen.</p>
                {/if}
                {#if readText}
                  <p class="text-muted-foreground">
                    Gelesen: <span class="font-mono text-xs break-words">{readText}</span>
                  </p>
                {/if}
              </div>
              <div class="flex flex-wrap gap-2 pl-8">
                {#if hasAmountMismatch(position)}
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11"
                    onclick={() => takeCalculatedAmount(index)}
                    {disabled}
                  >
                    {formatEur(calculatedAmountOf(position))} übernehmen
                  </Button>
                {:else if position.is_valid === true}
                  <Button
                    type="button"
                    variant="outline"
                    class="h-11"
                    onclick={() => confirm(index)}
                    {disabled}
                  >
                    Stimmt so
                  </Button>
                {/if}
                <Button
                  type="button"
                  variant="outline"
                  class="h-11"
                  aria-label="Position {index + 1} ändern"
                  onclick={() => edit(index)}
                  {disabled}
                >
                  Ändern
                </Button>
                {#if onShowInPhoto && position.line_index != null}
                  <Button
                    type="button"
                    variant="ghost"
                    class="h-11 @3xl:hidden"
                    onclick={() => onShowInPhoto(position)}
                  >
                    Im Foto zeigen
                  </Button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}

      {#if passing.length > 0}
        <Collapsible bind:open class={attention.length > 0 ? 'border-t border-border' : undefined}>
          <CollapsibleTrigger
            class="group flex min-h-14 w-full items-center gap-3 px-4 text-left font-medium hover:bg-muted/50"
          >
            <CheckIcon class="size-5 shrink-0 text-success" />
            <span class="flex-1">{passingLabel}</span>
            <span class="text-muted-foreground tabular-nums">{formatEur(passingSum)}</span>
            <ChevronDownIcon
              class="size-5 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul class="border-t border-border">
              {#each passing as { position, index } (index)}
                <li
                  class="border-b border-border last:border-b-0"
                  onmouseenter={() => onPoint(position)}
                  onfocusin={() => onPoint(position)}
                >
                  <button
                    type="button"
                    class="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50"
                    onclick={() => edit(index)}
                    {disabled}
                  >
                    {@render line(position)}
                    <PencilIcon class="size-4 shrink-0 text-muted-foreground" />
                    <span class="sr-only">Position {index + 1} ändern</span>
                  </button>
                </li>
              {/each}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      {/if}
    </div>
  {:else}
    <p class="text-sm text-muted-foreground">Noch keine Positionen. Positionen sind optional.</p>
  {/if}

  <div class="flex flex-wrap gap-2">
    <Button type="button" variant="outline" class="h-11" onclick={add} {disabled}>
      <PlusIcon class="size-4" />
      Position hinzufügen
    </Button>
    {@render actions?.()}
  </div>
</section>

{#if editing && positions[editing.index]}
  {@const index = editing.index}
  <PositionEditor
    bind:position={positions[index]!}
    isNew={editing.isNew}
    readText={readTextOf(positions[index]!)}
    {showBenefitCategory}
    {onAmountChange}
    onResetBenefitCategory={() => onResetBenefitCategory(index)}
    onApply={apply}
    onDismiss={dismiss}
    onRemove={() => remove(index)}
  />
{/if}

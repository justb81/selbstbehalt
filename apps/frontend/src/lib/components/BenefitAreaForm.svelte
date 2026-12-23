<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One Leistungsbereich of a tariff (docs/architecture.md §5.2, §5.5 `included_benefits`): how
  much it pays, the rules that only some tariffs have, and a sample to check the entries
  against the tariff's own examples.

  The fields are read from `benefit` once, at construction.
-->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    benefitLimitScopeValues,
    formatEur,
    type BenefitCategory,
    type IncludedBenefit,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Label } from '@selbstbehalt/ui/label';
  import { cn } from '@selbstbehalt/ui/utils';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import {
    benefitForm,
    benefitOf,
    capLabel,
    formProblem,
    insuranceYearHint,
    LIMIT_SCOPE_WORDS,
    newLimit,
    sampleAmount,
    sampleRefund,
    waitingHint,
  } from '#lib/utils/benefit-form.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';
  import UnitInput from './UnitInput.svelte';

  let {
    category,
    benefit,
    start,
    birthDate,
    asOf,
    hasDeductible,
    withBeihilfe,
    saving,
    error,
    cancelHref,
    onSave,
  }: {
    category: BenefitCategory;
    /** Without one the area is new. */
    benefit: IncludedBenefit | undefined;
    /** First day of the cover, `null` when unknown. */
    start: string | null;
    birthDate: string | null;
    asOf: Date;
    hasDeductible: boolean;
    /** Beihilfe only concerns contracts that go with it. */
    withBeihilfe: boolean;
    saving: boolean;
    /** Why the last attempt to save failed. */
    error: string | null;
    cancelHref: string;
    onSave: (benefit: IncludedBenefit) => void;
  } = $props();

  let form = $state(untrack(() => benefitForm(benefit)));
  let element = $state<HTMLFormElement | null>(null);

  // Nothing is marked before the first attempt to save, afterwards every correction counts.
  let submitted = $state(false);
  const problem = $derived(submitted ? formProblem(form) : null);
  const entered = $derived(benefitOf(category, form));

  /** `undefined` until something is typed, so that the amount fits the tiers. */
  let typedSample = $state<number | null>();
  const sample = $derived(typedSample === undefined ? sampleAmount(form) : typedSample);
  const refund = $derived(
    entered && sample !== null
      ? sampleRefund(entered, sample, { start, birthDate, asOf })
      : undefined,
  );

  const idOf = (field: string) => `benefit-${field}`;
  /** What connects a field with the problem it has. */
  const fieldProps = (field: string) => ({
    id: idOf(field),
    'aria-invalid': problem?.field === field || undefined,
    'aria-describedby': problem?.field === field ? 'benefit-problem' : undefined,
  });

  async function focusField(field: string) {
    await tick();
    element?.querySelector<HTMLElement>(`#${idOf(field)}`)?.focus();
  }

  function submit() {
    submitted = true;
    if (problem) void focusField(problem.field);
    else if (entered) onSave(entered);
  }

  function addTier() {
    form.tiers.push({ upTo: null, pct: form.rest });
    void focusField(`tier-${form.tiers.length - 1}`);
  }

  function addCap() {
    form.firstYears.caps.push({ amount: null });
    void focusField(`cap-${form.firstYears.caps.length - 1}`);
  }

  function addLimit() {
    form.limits.rows.push(newLimit());
    void focusField(`limit-${form.limits.rows.length - 1}`);
  }

  const chipClass = (active: boolean) =>
    cn('h-11 px-4', active && 'border-primary bg-primary/10 font-semibold');
  const addClass = '-ml-3 h-11 px-3 text-primary';
  const removeClass = 'h-11 px-3 text-muted-foreground';
</script>

{#snippet chip(active: boolean, label: string, select: () => void)}
  <Button variant="outline" class={chipClass(active)} aria-pressed={active} onclick={select}>
    {label}
  </Button>
{/snippet}

<!-- Right below the field: at the end of the form it would be out of sight on a phone. -->
{#snippet problemOf(fields: string[])}
  {#if problem && fields.includes(problem.field)}
    <p id="benefit-problem" class="text-sm text-destructive">{problem.message}</p>
  {/if}
{/snippet}

{#snippet rule(id: string, title: string, hint: string, state: { on: boolean }, fields: Snippet)}
  <div class="space-y-3 border-t border-border py-3">
    <div class="flex min-h-11 items-center justify-between gap-4">
      <Label for={`benefit-${id}-on`} class="block min-w-0 space-y-0.5 text-base font-semibold">
        {title}
        <span class="block text-sm font-normal text-muted-foreground">{hint}</span>
      </Label>
      <Switch id={`benefit-${id}-on`} bind:checked={state.on} />
    </div>
    {#if state.on}{@render fields()}{/if}
  </div>
{/snippet}

{#snippet waitingFields()}
  <div class="flex items-center justify-between gap-3">
    <Label for={idOf('waiting')} class="text-base font-normal">Monate</Label>
    <UnitInput
      {...fieldProps('waiting')}
      inputmode="numeric"
      min="1"
      step="1"
      bind:value={form.waiting.months}
      class="w-24"
    />
  </div>
  {@render problemOf(['waiting'])}
{/snippet}

{#snippet firstYearsFields()}
  {#each form.firstYears.caps as cap, i (i)}
    <div class="flex items-center justify-between gap-3">
      <Label for={idOf(`cap-${i}`)} class="text-base font-normal">
        {capLabel(i)} <span class="sr-only">in Euro</span>
      </Label>
      <UnitInput {...fieldProps(`cap-${i}`)} unit="€" bind:value={cap.amount} class="w-36" />
    </div>
    {@render problemOf([`cap-${i}`])}
  {/each}
  <div class="flex flex-wrap gap-x-4">
    <Button variant="ghost" class={addClass} onclick={addCap}>+ Weiteres Jahr</Button>
    {#if form.firstYears.caps.length > 1}
      <Button variant="ghost" class={removeClass} onclick={() => form.firstYears.caps.pop()}>
        Letztes Jahr entfernen
      </Button>
    {/if}
  </div>
  <fieldset class="space-y-2">
    <legend class="text-sm font-medium">Danach</legend>
    <div class="flex flex-wrap gap-2">
      {@render chip(form.firstYears.openEnd, 'Ohne Grenze', () => (form.firstYears.openEnd = true))}
      {@render chip(
        !form.firstYears.openEnd,
        'Bleibt es dabei',
        () => (form.firstYears.openEnd = false),
      )}
    </div>
  </fieldset>
{/snippet}

{#snippet limitFields()}
  {#each form.limits.rows as limit, i (i)}
    {@const name = form.limits.rows.length > 1 ? `${i + 1}. Höchstbetrag` : 'Höchstens'}
    <fieldset class="space-y-3 not-first:border-t not-first:border-border not-first:pt-3">
      <legend class="sr-only">{name}</legend>
      <div class="flex items-center justify-between gap-3">
        <Label for={idOf(`limit-${i}`)} class="text-base font-normal">
          {name} <span class="sr-only">in Euro</span>
        </Label>
        <UnitInput {...fieldProps(`limit-${i}`)} unit="€" bind:value={limit.amount} class="w-36" />
      </div>
      {@render problemOf([`limit-${i}`])}
      <div class="flex flex-wrap gap-2">
        {#each benefitLimitScopeValues as scope (scope)}
          {@render chip(
            limit.scope === scope,
            LIMIT_SCOPE_WORDS[scope],
            () => (limit.scope = scope),
          )}
        {/each}
      </div>
      <div class="flex min-h-11 items-center justify-between gap-4">
        <Label for={`benefit-limit-${i}-age-on`} class="text-base font-normal">
          Nur in einem bestimmten Alter
        </Label>
        <Switch id={`benefit-limit-${i}-age-on`} bind:checked={limit.byAge} />
      </div>
      {#if limit.byAge}
        <div class="flex items-center gap-3">
          <Label for={idOf(`limit-${i}-from`)} class="text-base font-normal">von</Label>
          <UnitInput
            {...fieldProps(`limit-${i}-from`)}
            inputmode="numeric"
            min="0"
            step="1"
            bind:value={limit.from}
            class="w-20"
          />
          <Label for={idOf(`limit-${i}-to`)} class="text-base font-normal">bis</Label>
          <UnitInput
            {...fieldProps(`limit-${i}-to`)}
            inputmode="numeric"
            min="0"
            step="1"
            bind:value={limit.to}
            class="w-20"
          />
          <span>Jahre</span>
        </div>
        {@render problemOf([`limit-${i}-from`, `limit-${i}-to`])}
      {/if}
    </fieldset>
  {/each}
  <div class="flex flex-wrap gap-x-4">
    <Button variant="ghost" class={addClass} onclick={addLimit}>+ Weiterer Höchstbetrag</Button>
    {#if form.limits.rows.length > 1}
      <Button variant="ghost" class={removeClass} onclick={() => form.limits.rows.pop()}>
        Letzten entfernen
      </Button>
    {/if}
  </div>
{/snippet}

{#snippet beihilfeFields()}
  <div class="flex items-center justify-between gap-3">
    <Label for={idOf('beihilfe')} class="text-base font-normal">
      Anteil der Beihilfe <span class="sr-only">in Prozent</span>
    </Label>
    <UnitInput {...fieldProps('beihilfe')} unit="%" bind:value={form.beihilfe.pct} class="w-24" />
  </div>
  {@render problemOf(['beihilfe'])}
{/snippet}

<form
  bind:this={element}
  class="max-w-xl space-y-6"
  novalidate
  onsubmit={(e) => {
    e.preventDefault();
    submit();
  }}
>
  <div>
    <fieldset class="space-y-3 pb-3">
      <legend class="mb-2 text-sm font-medium">Der Tarif zahlt</legend>
      <div class="flex flex-wrap gap-2">
        {@render chip(!form.byAmount, 'Immer gleich viel', () => (form.byAmount = false))}
        {@render chip(form.byAmount, 'Je nach Betrag', () => (form.byAmount = true))}
      </div>
      {#if form.byAmount}
        {#each form.tiers as tier, i (i)}
          <div class="flex items-center gap-3">
            <span class="min-w-0 flex-1" aria-hidden="true">bis</span>
            <UnitInput
              {...fieldProps(`tier-${i}`)}
              aria-label={`${i + 1}. Stufe bis (€)`}
              unit="€"
              bind:value={tier.upTo}
              class="w-36"
            />
            <UnitInput
              {...fieldProps(`tier-${i}-pct`)}
              aria-label={`${i + 1}. Stufe (%)`}
              unit="%"
              bind:value={tier.pct}
              class="w-24"
            />
          </div>
          {@render problemOf([`tier-${i}`, `tier-${i}-pct`])}
        {/each}
        <div class="flex items-center gap-3">
          <Label for={idOf('rest')} class="min-w-0 flex-1 text-base font-normal">
            darüber <span class="sr-only">in Prozent</span>
          </Label>
          <UnitInput {...fieldProps('rest')} unit="%" bind:value={form.rest} class="w-24" />
        </div>
        {@render problemOf(['rest'])}
        <div class="flex flex-wrap gap-x-4">
          <Button variant="ghost" class={addClass} onclick={addTier}>+ Weitere Stufe</Button>
          {#if form.tiers.length > 1}
            <Button variant="ghost" class={removeClass} onclick={() => form.tiers.pop()}>
              Letzte Stufe entfernen
            </Button>
          {/if}
        </div>
      {:else}
        <div class="flex items-center gap-3">
          <Label for={idOf('rate')} class="min-w-0 flex-1 text-base font-normal">
            von jeder Rechnung <span class="sr-only">in Prozent</span>
          </Label>
          <UnitInput {...fieldProps('rate')} unit="%" bind:value={form.rate} class="w-24" />
        </div>
        {@render problemOf(['rate'])}
      {/if}
    </fieldset>

    {@render rule(
      'waiting',
      'Wartezeit',
      waitingHint(form.waiting, start, asOf),
      form.waiting,
      waitingFields,
    )}
    {@render rule(
      'years',
      'Erste Jahre begrenzt',
      form.firstYears.on ? insuranceYearHint(start, asOf) : 'Zum Beispiel bei einer Zahnstaffel',
      form.firstYears,
      firstYearsFields,
    )}
    {@render rule(
      'limits',
      'Höchstbetrag',
      'Im Jahr, je Behandlung oder insgesamt',
      form.limits,
      limitFields,
    )}
    {#if withBeihilfe}
      {@render rule(
        'beihilfe',
        'Beihilfe',
        'Der Tarif zahlt nur, was sie übrig lässt',
        form.beihilfe,
        beihilfeFields,
      )}
    {/if}
  </div>

  <section class="space-y-3 rounded-xl bg-primary/10 p-4" aria-labelledby="benefit-sample-title">
    <h2 id="benefit-sample-title" class="text-base font-semibold">Probe</h2>
    <div class="flex items-center justify-between gap-3">
      <Label for="benefit-sample" class="text-base font-normal">
        Bei einer Rechnung über <span class="sr-only">in Euro</span>
      </Label>
      <UnitInput
        id="benefit-sample"
        unit="€"
        bind:value={() => sample, (value) => (typedSample = value)}
        class="w-36 rounded-lg bg-background"
      />
    </div>
    <div aria-live="polite">
      {#if refund}
        <p class="flex items-baseline justify-between gap-3">
          <span>erstattet der Tarif{hasDeductible ? ', vor Abzug des Selbstbehalts' : ''}</span>
          <span class="shrink-0 text-lg font-bold tabular-nums">{formatEur(refund.amount)}</span>
        </p>
        {#if refund.note}<p class="pt-1 text-sm">{refund.note}</p>{/if}
      {:else}
        <p>
          {refund === null
            ? 'Dafür fehlt noch der Beginn der Versicherung.'
            : 'Das Ergebnis steht hier, sobald alle Felder ausgefüllt sind.'}
        </p>
      {/if}
    </div>
  </section>

  {#if error}
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  {/if}

  <div class={cn('flex gap-2', stickyActionsClass)}>
    <Button variant="outline" class="h-12 px-5 text-base sm:h-11" href={cancelHref}>
      Abbrechen
    </Button>
    <Button type="submit" class="h-12 flex-1 px-5 text-base sm:h-11 sm:flex-none" disabled={saving}>
      Speichern
    </Button>
  </div>
</form>

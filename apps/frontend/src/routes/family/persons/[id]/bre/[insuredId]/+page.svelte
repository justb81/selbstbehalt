<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Rückerstattung" (docs/architecture.md §5.2, §5.5 `bre_structure`): what the insurer pays
  back to a person who claims nothing. It belongs to the cover as a whole; which components
  it is calculated from is a property of each of them.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import MinusIcon from '@lucide/svelte/icons/minus';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import { toast } from 'svelte-sonner';
  import {
    TARIFF_COMPONENT_SHORT_LABELS,
    brePremiumOfYear,
    formatEur,
    leistungsjahrOf,
    roundCents,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import {
    ladderForm,
    ladderLevels,
    nextStep,
    stepLabel,
    type RefundUnit,
  } from '#lib/utils/refund-ladder.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';

  const family = getFamily();
  const personId = page.params.id as string;
  const personHref = resolve('/family/persons/[id]', { id: personId });

  // The form owns its fields from here on: this page is only rendered with the data loaded.
  const person = family.members.find(({ id }) => id === personId);
  const cover = person?.coverages.find(({ insured }) => insured.id === page.params.insuredId);
  const insured = cover?.insured;
  if (person) setBreadcrumbEntity(person.id, person.name);

  const initial = ladderForm(insured?.bre_structure);
  let paysBack = $state(insured?.bre_structure != null);
  let unit = $state<RefundUnit>(initial.unit);
  let steps = $state(initial.steps);
  let relevant = $state(
    (insured?.components ?? []).filter((c) => c.bre_relevant).map(({ id }) => id),
  );
  let claimFreeSince = $state(insured?.bre_structure?.current_streak_start ?? '');

  const premium = $derived(
    brePremiumOfYear(
      (insured?.components ?? []).map((component) => ({
        ...component,
        bre_relevant: relevant.includes(component.id),
      })),
      leistungsjahrOf(family.asOf),
    ),
  );

  let list = $state<HTMLElement | null>(null);
  let saving = $state(false);
  let error = $state<string | null>(null);

  /** Half a premium is the smallest step insurers use. */
  function change(index: number, by: number) {
    const step = steps[index]!;
    step.premiums = Math.max(0, (step.premiums ?? 0) + by);
  }

  async function addStep() {
    steps.push(nextStep(steps));
    await tick();
    list?.querySelector<HTMLElement>('li:last-child input')?.focus();
  }

  function toggleComponent(id: string) {
    relevant = relevant.includes(id) ? relevant.filter((other) => other !== id) : [...relevant, id];
  }

  /** Set when the device is offline: the changes are stored and sent later. */
  let queued: string | null = null;

  async function send(request: () => Promise<unknown>) {
    try {
      await request();
    } catch (e) {
      if (!(e instanceof OfflineQueuedError)) throw e;
      queued = e.message;
    }
  }

  async function save() {
    if (!insured) return;
    error = null;
    const levels = ladderLevels({ unit, steps });
    if (paysBack && !levels) {
      error = 'Bitte für jede Stufe eingeben, wie viel es zurückgibt.';
      return;
    }
    if (paysBack && relevant.length === 0) {
      error = 'Bitte mindestens einen Baustein wählen, der zählt.';
      return;
    }
    saving = true;
    try {
      const changed = paysBack
        ? insured.components.filter((c) => c.bre_relevant !== relevant.includes(c.id))
        : [];
      for (const { id, bre_relevant } of changed) {
        await send(() => api.tariffComponents.update(id, { bre_relevant: !bre_relevant }));
      }
      await send(() =>
        api.insured.update(insured.id, {
          bre_structure:
            paysBack && levels
              ? { type: 'staffel', levels, current_streak_start: claimFreeSince || null }
              : null,
        }),
      );
    } catch (e) {
      saving = false;
      error = e instanceof Error ? e.message : 'Speichern fehlgeschlagen.';
      return;
    }
    if (queued) {
      toast(queued);
    } else {
      await family.load();
      toast.success('Rückerstattung gespeichert.');
    }
    await goto(personHref);
  }

  const chipClass = (active: boolean) =>
    cn('h-11 px-4', active && 'border-primary bg-primary/10 font-semibold');
</script>

<svelte:head><title>Rückerstattung · selbstbehalt</title></svelte:head>

{#snippet unitButton(value: RefundUnit, label: string)}
  <Button
    variant="outline"
    class={chipClass(unit === value)}
    aria-pressed={unit === value}
    onclick={() => (unit = value)}
  >
    {label}
  </Button>
{/snippet}

<div class="space-y-6">
  <div class="space-y-1">
    <h1 class="text-2xl font-bold tracking-tight">Rückerstattung</h1>
    {#if person && cover}
      <p class="text-muted-foreground">{person.name} · {cover.contract.insurer_name}</p>
    {/if}
  </div>

  {#if !insured}
    <ErrorState message="Diese Versicherung gibt es nicht mehr." onRetry={() => family.load()} />
  {:else}
    <form
      class="space-y-6"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="flex min-h-11 items-center justify-between gap-4">
        <Label for="refund-on" class="block min-w-0 space-y-0.5 text-base font-semibold">
          Die Kasse zahlt Beiträge zurück
          <span class="block text-sm font-normal text-muted-foreground">
            Wenn sie ein Jahr lang nichts erstatten musste.
          </span>
        </Label>
        <Switch id="refund-on" bind:checked={paysBack} />
      </div>

      {#if paysBack}
        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Angabe in</legend>
          <div class="flex flex-wrap gap-2">
            {@render unitButton('premiums', 'Monatsbeiträgen')}
            {@render unitButton('euro', 'Euro')}
          </div>
        </fieldset>

        <div class="space-y-1">
          <Card class="gap-0 py-0">
            <ol bind:this={list}>
              {#each steps as step, i (i)}
                {@const label = stepLabel(step, i === steps.length - 1)}
                <li
                  class="flex min-h-16 items-center gap-3 border-b border-border py-2 pr-2 pl-4 last:border-b-0"
                >
                  <div class="min-w-0 flex-1">
                    <Label for={`refund-step-${i}`} class="text-base font-semibold">{label}</Label>
                    {#if unit === 'premiums'}
                      <p class="text-sm text-muted-foreground tabular-nums">
                        {formatEur(roundCents((step.premiums ?? 0) * premium))}
                      </p>
                    {/if}
                  </div>
                  {#if unit === 'premiums'}
                    <Button
                      variant="outline"
                      size="icon"
                      class="size-11 rounded-full"
                      aria-label={`${label}: weniger`}
                      disabled={(step.premiums ?? 0) <= 0}
                      onclick={() => change(i, -0.5)}
                    >
                      <MinusIcon class="size-5" />
                    </Button>
                    <Input
                      id={`refund-step-${i}`}
                      type="number"
                      inputmode="decimal"
                      min="0"
                      step="any"
                      bind:value={step.premiums}
                      aria-describedby="refund-unit"
                      class="h-11 w-16 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      class="size-11 rounded-full"
                      aria-label={`${label}: mehr`}
                      onclick={() => change(i, 0.5)}
                    >
                      <PlusIcon class="size-5" />
                    </Button>
                  {:else}
                    <Input
                      id={`refund-step-${i}`}
                      type="number"
                      inputmode="decimal"
                      min="0"
                      step="0.01"
                      bind:value={step.euro}
                      aria-describedby="refund-unit"
                      class="h-11 w-32 text-right tabular-nums"
                    />
                  {/if}
                </li>
              {/each}
            </ol>
          </Card>
          <p id="refund-unit" class="text-sm text-muted-foreground">
            {unit === 'premiums' ? 'Anzahl der Monatsbeiträge' : 'Betrag in Euro'}
          </p>
          <div class="flex flex-wrap gap-x-4">
            <Button variant="ghost" class="-ml-3 h-11 px-3 text-primary" onclick={addStep}>
              + Weitere Stufe
            </Button>
            {#if steps.length > 1}
              <Button
                variant="ghost"
                class="h-11 px-3 text-muted-foreground"
                onclick={() => steps.pop()}
              >
                Letzte Stufe entfernen
              </Button>
            {/if}
          </div>
        </div>

        {#if insured.components.length > 1}
          <fieldset class="space-y-2">
            <legend class="text-sm font-medium">Diese Bausteine zählen</legend>
            <div class="flex flex-wrap gap-2">
              {#each insured.components as { id, kind } (id)}
                {@const active = relevant.includes(id)}
                <Button
                  variant="outline"
                  class={chipClass(active)}
                  aria-pressed={active}
                  onclick={() => toggleComponent(id)}
                >
                  {TARIFF_COMPONENT_SHORT_LABELS[kind]}
                </Button>
              {/each}
            </div>
            <p class="text-sm text-muted-foreground">
              Aus ihrem Beitrag wird gerechnet. Was die anderen auszahlen, schadet der
              Rückerstattung nicht.
            </p>
          </fieldset>
        {/if}

        <div class="space-y-1.5">
          <Label for="refund-since">Die Kasse hat nichts ausgezahlt seit</Label>
          <Input
            id="refund-since"
            type="date"
            bind:value={claimFreeSince}
            class="h-11 sm:max-w-xs"
          />
        </div>
      {/if}

      {#if error}
        <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      {/if}

      <div class={cn('flex gap-2', stickyActionsClass)}>
        <Button variant="outline" class="h-12 px-5 text-base sm:h-11" href={personHref}>
          Abbrechen
        </Button>
        <Button
          type="submit"
          class="h-12 flex-1 px-5 text-base sm:h-11 sm:flex-none"
          disabled={saving}
        >
          Speichern
        </Button>
      </div>
    </form>
  {/if}
</div>

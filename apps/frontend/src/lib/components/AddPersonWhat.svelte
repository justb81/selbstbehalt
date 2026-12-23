<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- „Person aufnehmen", what the cover consists of and what it costs, and since when. -->
<script lang="ts">
  import {
    TARIFF_COMPONENT_SHORT_LABELS,
    paysInvoices,
    tariffComponentKindValues,
    type ContractType,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import {
    componentsFrom,
    newDraft,
    takenOver,
    type Template,
    type WhatForm,
  } from '#lib/utils/add-person.js';
  import { fieldProps, type FormProblem } from '#lib/utils/form-problem.js';
  import Chip from './Chip.svelte';
  import FieldProblem from './FieldProblem.svelte';
  import UnitInput from './UnitInput.svelte';

  let {
    form = $bindable(),
    templates,
    type,
    asOf,
    problem,
  }: {
    form: WhatForm;
    /** Those whose components can be taken over. */
    templates: Template[];
    type: ContractType;
    asOf: Date;
    problem: FormProblem | null;
  } = $props();

  const propsOf = (field: string) => fieldProps('add', field, problem);
  const template = $derived(templates.find(({ cover }) => cover.insured.id === form.templateId));
  const missingKinds = $derived(
    tariffComponentKindValues.filter((kind) => !form.drafts.some((draft) => draft.kind === kind)),
  );

  const takeFrom = (chosen: Template | undefined) =>
    Object.assign(form, componentsFrom(chosen, type, asOf));
</script>

{#if templates.length > 0}
  <fieldset>
    <legend class="mb-2 text-sm font-medium">Übernehmen von</legend>
    <div class="flex flex-wrap gap-2">
      {#each templates as option (option.cover.insured.id)}
        <Chip active={option === template} onclick={() => takeFrom(option)}>
          {option.person.shortName}
        </Chip>
      {/each}
      <Chip active={!template} onclick={() => takeFrom(undefined)}>Niemand</Chip>
    </div>
  </fieldset>
{/if}

<fieldset id="add-components" tabindex="-1" class="min-w-0 space-y-3 outline-none">
  <legend class="sr-only">Bausteine</legend>
  {#if form.drafts.length > 0}
    <p class="mb-2 flex justify-between gap-3 text-sm font-medium" aria-hidden="true">
      <span>Baustein</span> <span>Beitrag im Monat</span>
    </p>
    <Card class="gap-0 py-0">
      <ul>
        {#each form.drafts as draft, i (i)}
          {@const name = TARIFF_COMPONENT_SHORT_LABELS[draft.kind]}
          <li class="space-y-3 border-b border-border px-4 py-3 last:border-b-0">
            <div class="flex min-h-11 items-center gap-3">
              <Checkbox
                id={`add-on-${i}`}
                class="size-6"
                bind:checked={draft.on}
                aria-labelledby={`add-on-${i}-label`}
              />
              <Label
                id={`add-on-${i}-label`}
                for={`add-on-${i}`}
                class="block min-w-0 flex-1 text-base font-semibold break-words"
              >
                {name}
                {#if draft.source?.tariff_name}
                  <span class="block text-sm font-normal text-muted-foreground">
                    {draft.source.tariff_name}
                  </span>
                {/if}
              </Label>
              {#if draft.on}
                <UnitInput
                  {...propsOf(`premium-${i}`)}
                  aria-label={`${name}: Beitrag im Monat in Euro`}
                  unit="€"
                  bind:value={draft.premium}
                  class="w-32"
                />
              {/if}
            </div>
            {#if draft.on}
              <FieldProblem form="add" fields={[`premium-${i}`]} {problem} />
              {#if !draft.source}
                <div class="flex items-center justify-between gap-3 pl-9">
                  <Label for={`add-tariff-${i}`} class="text-base font-normal">
                    Tarif <span class="sr-only">{name}</span>
                  </Label>
                  <Input
                    id={`add-tariff-${i}`}
                    bind:value={draft.tariffName}
                    autocomplete="off"
                    placeholder="falls bekannt"
                    class="h-11 w-40"
                  />
                </div>
                {#if paysInvoices(draft.kind)}
                  <div class="flex items-center justify-between gap-3 pl-9">
                    <Label for={`add-retention-${i}`} class="text-base font-normal">
                      Selbstbehalt im Jahr <span class="sr-only">{name}, in Euro</span>
                    </Label>
                    <UnitInput
                      {...propsOf(`retention-${i}`)}
                      unit="€"
                      placeholder="keiner"
                      bind:value={draft.selfRetention}
                      class="w-32"
                    />
                  </div>
                  <FieldProblem form="add" fields={[`retention-${i}`]} {problem} />
                {/if}
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    </Card>
  {/if}
  {#if template}
    <p class="text-muted-foreground">{takenOver(form, template, asOf)}</p>
  {/if}
  {#if missingKinds.length > 0}
    <div class="flex flex-wrap gap-2">
      {#each missingKinds as kind (kind)}
        <Button
          variant="outline"
          class="h-11 px-4"
          onclick={() => form.drafts.push(newDraft(kind))}
        >
          + {TARIFF_COMPONENT_SHORT_LABELS[kind]}
        </Button>
      {/each}
    </div>
  {/if}
  <FieldProblem form="add" fields={['components']} {problem} />
</fieldset>

<div class="space-y-1.5">
  <Label for="add-start">Versichert seit</Label>
  <Input {...propsOf('start')} type="date" bind:value={form.start} class="h-12 text-base sm:h-11" />
  <FieldProblem form="add" fields={['start']} {problem} />
</div>

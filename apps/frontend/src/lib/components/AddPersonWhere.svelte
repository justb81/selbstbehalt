<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- „Person aufnehmen", where she is insured: on a contract of the family or on a new one. -->
<script lang="ts">
  import { CONTRACT_TYPE_LABELS, contractTypeValues, type Contract } from '@selbstbehalt/shared';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { insuredAlike, NEW, SELF, type WhereForm } from '#lib/utils/add-person.js';
  import type { FamilyMember } from '#lib/utils/family.js';
  import { fieldProps, type FormProblem } from '#lib/utils/form-problem.js';
  import Chip from './Chip.svelte';
  import ChoiceCard from './ChoiceCard.svelte';
  import FieldProblem from './FieldProblem.svelte';

  let {
    form = $bindable(),
    contracts,
    members,
    personId,
    shortName,
    problem,
  }: {
    form: WhereForm;
    /** Those to choose from; without one only a new contract can be entered. */
    contracts: Contract[];
    members: FamilyMember[];
    /** Who is being added, `null` for someone new. */
    personId: string | null;
    shortName: string;
    problem: FormProblem | null;
  } = $props();

  const propsOf = (field: string) => fieldProps('add', field, problem);
  const holders = $derived([
    { id: SELF, label: shortName },
    ...members.filter(({ id }) => id !== personId).map((m) => ({ id: m.id, label: m.shortName })),
    { id: NEW, label: 'Jemand anderes' },
  ]);
</script>

{#if contracts.length > 0}
  <fieldset id="add-contract" tabindex="-1" class="min-w-0 space-y-2 outline-none">
    <legend class="sr-only">Vertrag</legend>
    {#each contracts as { id, insurer_name } (id)}
      <ChoiceCard
        active={form.contractId === id}
        title={insurer_name}
        detail={insuredAlike(members, id)}
        onclick={() => (form.contractId = id)}
      />
    {/each}
    <ChoiceCard
      active={form.contractId === NEW}
      title="Neuer Vertrag"
      detail="Andere Kasse oder eigener Vertrag"
      onclick={() => (form.contractId = NEW)}
    />
    <FieldProblem form="add" fields={['contract']} {problem} />
  </fieldset>
{/if}

{#if form.contractId === NEW}
  <div class="space-y-1.5">
    <Label for="add-insurer">Versicherer</Label>
    <Input
      {...propsOf('insurer')}
      bind:value={form.insurer}
      autocomplete="off"
      class="h-12 text-base sm:h-11"
    />
    <FieldProblem form="add" fields={['insurer']} {problem} />
  </div>
  <div class="space-y-1.5">
    <Label for="add-number">Vertragsnummer, falls bekannt</Label>
    <Input
      {...propsOf('number')}
      bind:value={form.number}
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck="false"
      class="h-12 text-base sm:h-11"
    />
  </div>
  <fieldset id="add-holder" tabindex="-1" class="min-w-0 space-y-2 outline-none">
    <legend class="mb-2 text-sm font-medium">Wer ist Versicherungsnehmer?</legend>
    <div class="flex flex-wrap gap-2">
      {#each holders as { id, label } (id)}
        <Chip active={form.holderId === id} onclick={() => (form.holderId = id)}>{label}</Chip>
      {/each}
    </div>
    <FieldProblem form="add" fields={['holder']} {problem} />
    {#if form.holderId === NEW}
      <div class="space-y-1.5 pt-1">
        <Label for="add-holder-name">Name des Versicherungsnehmers</Label>
        <Input
          {...propsOf('holder-name')}
          bind:value={form.holderName}
          autocomplete="off"
          autocapitalize="words"
          class="h-12 text-base sm:h-11"
        />
        <FieldProblem form="add" fields={['holder-name']} {problem} />
      </div>
    {/if}
  </fieldset>
  <fieldset>
    <legend class="mb-2 text-sm font-medium">Art</legend>
    <div class="flex flex-wrap gap-2">
      {#each contractTypeValues as type (type)}
        <Chip active={form.type === type} onclick={() => (form.type = type)}>
          {CONTRACT_TYPE_LABELS[type]}
        </Chip>
      {/each}
    </div>
  </fieldset>
{/if}

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- „Person aufnehmen", who it is: someone new, or someone of the family for another cover. -->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { todayIso } from '@selbstbehalt/shared';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { insuredWith, NEW, sameNamed, type WhoForm } from '#lib/utils/add-person.js';
  import type { FamilyMember } from '#lib/utils/family.js';
  import { fieldProps, type FormProblem } from '#lib/utils/form-problem.js';
  import ChoiceCard from './ChoiceCard.svelte';
  import FieldProblem from './FieldProblem.svelte';

  let {
    form = $bindable(),
    members,
    candidates,
    asOf,
    problem,
  }: {
    form: WhoForm;
    members: FamilyMember[];
    /** Those who can be chosen instead of entering someone new. */
    candidates: FamilyMember[];
    asOf: Date;
    problem: FormProblem | null;
  } = $props();

  const propsOf = (field: string) => fieldProps('add', field, problem);
  const known = $derived(form.name.trim() ? sameNamed(members, form.name) : undefined);
</script>

{#if candidates.length > 0}
  <fieldset id="add-person" tabindex="-1" class="min-w-0 space-y-2 outline-none">
    <legend class="sr-only">Person</legend>
    {#each candidates as candidate (candidate.id)}
      <ChoiceCard
        active={form.personId === candidate.id}
        title={candidate.name}
        detail={insuredWith(candidate)}
        onclick={() => (form.personId = candidate.id)}
      />
    {/each}
    <ChoiceCard
      active={form.personId === NEW}
      title="Jemand Neues"
      detail="Noch nicht in der Familie"
      onclick={() => (form.personId = NEW)}
    />
    <FieldProblem form="add" fields={['person']} {problem} />
  </fieldset>
{/if}

{#if form.personId === NEW}
  <div class="space-y-1.5">
    <Label for="add-name">Name</Label>
    <Input
      {...propsOf('name')}
      bind:value={form.name}
      autocomplete="off"
      autocapitalize="words"
      class="h-12 text-base sm:h-11"
    />
    <FieldProblem form="add" fields={['name']} {problem} />
    {#if known}
      <p class="text-sm">
        {known.name} gehört schon zur Familie.
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, plus the person -->
        <a href={`${resolve('/family/new')}?person=${known.id}`} class="font-medium underline">
          Weitere Versicherung für {known.shortName}
        </a>
      </p>
    {/if}
  </div>
  <div class="space-y-1.5">
    <Label for="add-birth">Geburtsdatum</Label>
    <Input
      {...propsOf('birth')}
      type="date"
      max={todayIso(asOf)}
      bind:value={form.birthDate}
      class="h-12 text-base sm:h-11"
    />
    <FieldProblem form="add" fields={['birth']} {problem} />
  </div>
  <p class="text-muted-foreground">
    An Name und Geburtsdatum erkennt die App, für wen eine Rechnung ist.
  </p>
{/if}

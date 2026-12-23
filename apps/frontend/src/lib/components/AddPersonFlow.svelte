<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Person aufnehmen" (docs/architecture.md §5.2): who, where and what, one question at a time.
  A step whose answer is already known from where the user came is left out. Nothing is
  stored before the last one.

  The family is read once, at construction: what is stored on the way must not change the
  questions.
-->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { InsuredPersonCreate } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import type { Family } from '#lib/stores/family.svelte.js';
  import {
    componentsFrom,
    contractOf,
    coverOfForm,
    NEW,
    notOnContract,
    openContracts,
    personOf,
    SELF,
    shortNameOf,
    suggestedHolder,
    suggestedStart,
    templatesOn,
    whatProblem,
    whereProblem,
    whoProblem,
    type WhatForm,
    type WhereForm,
    type WhoForm,
  } from '#lib/utils/add-person.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';
  import AddPersonWhat from './AddPersonWhat.svelte';
  import AddPersonWhere from './AddPersonWhere.svelte';
  import AddPersonWho from './AddPersonWho.svelte';

  type Step = 'who' | 'where' | 'what';

  let {
    family,
    personId = null,
    contractId = null,
    step,
    cancelHref,
    onStep,
    onBack,
    onSaved,
    onQueued,
  }: {
    family: Family;
    /** Someone of the family, who gets another cover. */
    personId?: string | null;
    /** The contract it is about, or `NEW` for one that is still to be entered. */
    contractId?: string | null;
    /** The step to show, counted from 0. One that is not reached yet is not shown. */
    step: number;
    cancelHref: string;
    onStep: (step: number) => void;
    onBack: () => void;
    onSaved: (personId: string, shortName: string) => void;
    /** The device is offline: what was entered is stored and sent later. */
    onQueued: (message: string, personId: string | null) => void;
  } = $props();

  const { members, contracts, asOf, given } = untrack(() => ({
    members: family.members,
    contracts: family.contracts ?? [],
    asOf: family.asOf,
    given: { personId, contractId },
  }));
  const givesContract = given.contractId !== null && given.contractId !== NEW;
  const candidates =
    given.contractId === null
      ? []
      : givesContract
        ? notOnContract(members, given.contractId!)
        : members;

  const steps: Step[] = [
    ...(given.personId ? [] : (['who'] as const)),
    ...(givesContract ? [] : (['where'] as const)),
    'what',
  ];
  let reached = $state(0);
  const index = $derived(Math.min(step, reached));
  const current = $derived(steps[index]!);
  const isLast = $derived(index === steps.length - 1);

  // ── The answers ────────────────────────────────────────────────────────────

  let who = $state<WhoForm>({
    personId: given.personId ?? (candidates.length > 0 ? null : NEW),
    name: '',
    birthDate: '',
  });
  const member = $derived(members.find(({ id }) => id === who.personId));
  const birthDate = $derived(member ? member.birthDate : who.birthDate || null);
  const shortName = $derived(member?.shortName ?? shortNameOf(members, who.name));

  let where = $state<WhereForm>({
    contractId: given.contractId,
    insurer: '',
    number: '',
    type: 'vollversicherung',
    holderId: null,
    holderName: '',
  });
  const selectable = $derived(
    given.contractId === null ? openContracts(contracts, member, asOf) : [],
  );
  const contract = $derived(contracts.find(({ id }) => id === where.contractId));
  const type = $derived(contract?.type ?? where.type);

  let what = $state<WhatForm>({ templateId: null, drafts: [], start: '' });
  const templates = $derived(contract ? templatesOn(members, contract.id, birthDate) : []);
  const template = $derived(templates.find(({ cover }) => cover.insured.id === what.templateId));

  /** What the user has not answered yet gets the most likely answer. */
  function suggest(next: Step) {
    if (next === 'where') {
      const isOpen = selectable.some(({ id }) => id === where.contractId);
      if (!isOpen && where.contractId !== NEW) {
        where.contractId =
          selectable.length === 0 ? NEW : selectable.length === 1 ? selectable[0]!.id : null;
      }
      where.holderId ??= suggestedHolder(birthDate, members, contracts, asOf);
    } else if (next === 'what') {
      // Built on the answers before it: with other ones it starts anew.
      const basis = JSON.stringify([where.contractId, type, birthDate]);
      if (basis === whatBasis) return;
      whatBasis = basis;
      what = {
        ...componentsFrom(templates[0], type, asOf),
        start: suggestedStart(contract, birthDate),
      };
    }
  }
  let whatBasis = '';
  suggest(steps[0]!);

  // ── The way through ────────────────────────────────────────────────────────

  let heading = $state<HTMLElement | null>(null);
  let element = $state<HTMLFormElement | null>(null);

  /** The step that was tried to leave. Nothing is marked before, every correction counts after. */
  let tried = $state<Step | null>(null);
  const problem = $derived.by(() => {
    if (tried !== current) return null;
    if (current === 'who') return whoProblem(who, asOf);
    return current === 'where' ? whereProblem(where) : whatProblem(what);
  });

  let shownIndex = 0;
  $effect(() => {
    if (index === shownIndex) return;
    shownIndex = index;
    void tick().then(() => heading?.focus());
  });

  async function submit() {
    tried = current;
    if (problem) {
      await tick();
      element?.querySelector<HTMLElement>(`#add-${problem.field}`)?.focus();
    } else if (isLast) {
      await save();
    } else {
      tried = null;
      const next = index + 1;
      suggest(steps[next]!);
      reached = Math.max(reached, next);
      onStep(next);
    }
  }

  const title = $derived(
    current === 'who'
      ? candidates.length > 0
        ? 'Wer ist versichert?'
        : 'Wer ist neu dabei?'
      : current === 'where'
        ? `Wo ist ${shortName} versichert?`
        : `Welche Bausteine hat ${shortName}?`,
  );

  // ── Saving ─────────────────────────────────────────────────────────────────

  let saving = $state(false);
  let error = $state<string | null>(null);

  /** What an attempt has already stored, so that the next one does not create it again. */
  const stored: { person?: string; holder?: string; contract?: string } = {};
  let isDone = false;
  onDestroy(() => {
    if (!isDone && stored.person) void family.load();
  });

  async function storePerson(): Promise<string> {
    if (member) return member.id;
    const data = personOf(who);
    if (stored.person) await api.persons.update(stored.person, data);
    else stored.person = (await api.persons.create(data)).id;
    return stored.person;
  }

  async function storeHolder(insuredId: string): Promise<string> {
    if (where.holderId === SELF) return insuredId;
    if (where.holderId !== NEW) return where.holderId!;
    const data = { name: where.holderName.trim() };
    if (stored.holder) await api.persons.update(stored.holder, data);
    else stored.holder = (await api.persons.create(data)).id;
    return stored.holder;
  }

  async function storeContract(insuredId: string): Promise<string> {
    if (contract) return contract.id;
    const data = contractOf(where, await storeHolder(insuredId), what.start);
    if (stored.contract) await api.contracts.update(stored.contract, data);
    else stored.contract = (await api.contracts.create(data)).id;
    return stored.contract;
  }

  async function save() {
    // Plain data: the queue for offline changes cannot store a reactive proxy.
    const cover: Omit<InsuredPersonCreate, 'contract_id' | 'person_id'> = coverOfForm(
      $state.snapshot(what) as WhatForm,
      template,
      asOf,
    );
    saving = true;
    error = null;
    let person = member?.id ?? null;
    try {
      // What builds on an answer of the server cannot wait for the connection.
      if (!member || !contract) await api.health();
      person = await storePerson();
      const target = await storeContract(person);
      await api.insured.create(target, { ...cover, person_id: person });
      isDone = true;
      await family.load();
      onSaved(person, shortName);
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        onQueued(e.message, person);
        return;
      }
      error = e instanceof Error ? e.message : 'Speichern fehlgeschlagen.';
      saving = false;
    }
  }
</script>

<form
  bind:this={element}
  class="max-w-xl space-y-6"
  novalidate
  onsubmit={(e) => {
    e.preventDefault();
    void submit();
  }}
>
  <div class="space-y-4">
    {#if steps.length > 1}
      <div class="space-y-2">
        <p class="text-sm text-muted-foreground">Schritt {index + 1} von {steps.length}</p>
        <div class="flex gap-1.5" aria-hidden="true">
          {#each steps as name, i (name)}
            <span class={cn('h-1 flex-1 rounded-full', i <= index ? 'bg-primary' : 'bg-border')}
            ></span>
          {/each}
        </div>
      </div>
    {/if}
    <h1
      bind:this={heading}
      tabindex="-1"
      class="scroll-mt-32 text-2xl font-bold tracking-tight break-words outline-none"
    >
      {title}
    </h1>
  </div>

  {#if current === 'who'}
    <AddPersonWho bind:form={who} {members} {candidates} {asOf} {problem} />
  {:else if current === 'where'}
    <AddPersonWhere
      bind:form={where}
      contracts={selectable}
      {members}
      personId={member?.id ?? null}
      {shortName}
      {problem}
    />
  {:else}
    <AddPersonWhat bind:form={what} {templates} {type} {asOf} {problem} />
  {/if}

  {#if error}
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  {/if}

  <div class={cn('flex gap-2', stickyActionsClass)}>
    {#if index === 0}
      <Button variant="outline" class="h-12 px-5 text-base sm:h-11" href={cancelHref}>
        Abbrechen
      </Button>
    {:else}
      <Button
        variant="outline"
        class="h-12 px-5 text-base sm:h-11"
        disabled={saving}
        onclick={onBack}
      >
        Zurück
      </Button>
    {/if}
    <Button
      type="submit"
      class="h-auto min-h-12 min-w-0 flex-1 shrink px-5 py-1.5 text-base wrap-anywhere whitespace-normal sm:min-h-11 sm:flex-initial"
      disabled={saving}
    >
      {isLast ? `${shortName} aufnehmen` : 'Weiter'}
    </Button>
  </div>
</form>

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Who the invoice is for (docs/architecture.md §6.1). Shows what the scan says about the
  person: recognised, to be confirmed, or open. A name that stands only in the address
  replaces the picker by a question, so that nobody saves a child's invoice for a parent
  by overlooking a hint.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Label } from '@selbstbehalt/ui/label';
  import type { PersonOption, PersonSuggestion } from '#lib/utils/person-recognition.js';
  import OptionSelect from './OptionSelect.svelte';

  let {
    options,
    value,
    suggestion,
    disabled = false,
    onChoose,
  }: {
    options: PersonOption[];
    /** The person in effect, chosen or recognised; empty while nobody is. */
    value: string;
    /** What the scan says; `null` once the user has chosen. */
    suggestion: PersonSuggestion | null;
    disabled?: boolean;
    onChoose: (optionId: string) => void;
  } = $props();

  let trigger = $state<HTMLElement | null>(null);
  let question = $state<HTMLElement | null>(null);
  let demanded = $state(false);
  /** The question answered with „Andere Person"; the next scan may ask again. */
  let declined = $state.raw<PersonSuggestion | null>(null);

  const asking = $derived(
    suggestion?.kind === 'confirm' && suggestion !== declined ? suggestion : null,
  );
  const hint = $derived.by(() => {
    if (suggestion?.kind === 'choose') return suggestion.hint;
    return suggestion?.kind === 'preselect' && suggestion.recognised
      ? 'Auf der Rechnung erkannt'
      : null;
  });

  async function answer(optionId: string | null) {
    if (optionId) onChoose(optionId);
    else declined = suggestion;
    await tick();
    trigger?.focus();
  }

  /** The form cannot be saved without a person: says so here and brings the field into view. */
  export function demandChoice() {
    demanded = true;
    (question ?? trigger)?.focus();
  }
</script>

{#if asking}
  <Alert class="border-warning/60 bg-warning/10">
    <AlertDescription class="space-y-3 text-foreground">
      <div>
        <div
          bind:this={question}
          id="person-question"
          tabindex="-1"
          class="text-base font-semibold outline-none"
        >
          Ist die Rechnung für {asking.name}?
        </div>
        Der Name steht nur in der Anschrift. Bei Kindern steht dort oft ein Elternteil.
      </div>
      <div class="flex flex-wrap gap-2" role="group" aria-labelledby="person-question">
        <Button
          variant="outline"
          class="h-11 flex-1"
          {disabled}
          onclick={() => answer(asking.optionId)}
        >
          Ja, für {asking.name}
        </Button>
        <Button variant="outline" class="h-11 flex-1" {disabled} onclick={() => answer(null)}>
          Andere Person
        </Button>
      </div>
      {#if demanded}
        <p class="text-sm text-destructive">Bitte zuerst diese Frage beantworten.</p>
      {/if}
    </AlertDescription>
  </Alert>
{:else}
  <div class="space-y-1.5">
    <Label for="field-insured">
      Versicherte Person <span class="text-destructive">*</span>
    </Label>
    <OptionSelect
      id="field-insured"
      bind:ref={trigger}
      {value}
      onValueChange={onChoose}
      disabled={disabled || options.length === 0}
      items={options.map((o) => ({ value: o.id, label: o.label }))}
      placeholder="Bitte wählen …"
      triggerClass="w-full data-[size=default]:h-11"
      aria-describedby="person-hint"
    />
    <div id="person-hint" class="text-sm">
      {#if hint}<p role="status" class="text-muted-foreground">{hint}</p>{/if}
      {#if demanded && !value}
        <p role="alert" class="text-destructive">Bitte eine versicherte Person auswählen.</p>
      {/if}
    </div>
  </div>
{/if}

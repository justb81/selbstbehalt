<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Asks which practice an invoice is from when the name was read almost like a known one,
  or when only the text names one (docs/architecture.md §6.1). Without the question every
  misread name would become a practice of its own.
-->
<script lang="ts">
  import type { Provider } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import type { ProviderSuggestion } from '#lib/utils/provider-recognition.js';

  let {
    suggestion,
    readName,
    disabled = false,
    onAnswer,
  }: {
    suggestion: Extract<ProviderSuggestion, { kind: 'ask' }>;
    /** The name as it was read; empty when none was. */
    readName: string;
    disabled?: boolean;
    /** `null`: none of them. */
    onAnswer: (provider: Provider | null) => void;
  } = $props();

  let question = $state<HTMLElement | null>(null);
  let demanded = $state(false);

  const only = $derived(
    suggestion.candidates.length === 1 ? (suggestion.candidates[0] ?? null) : null,
  );
  const explanation = $derived.by(() => {
    const read = readName && `Gelesen wurde „${readName}“.`;
    if (suggestion.reason === 'named') {
      return `${read} Auf der Rechnung steht auch der Name ${only ? 'dieser Praxis' : 'von diesen'}.`;
    }
    return `${read} ${only ? 'Sagst du Ja' : 'Wählst du eine aus'}, merkt sich die App diese Schreibweise.`;
  });

  /** Saving needs the answer: says so here and brings the question into view. */
  export function demandChoice() {
    demanded = true;
    question?.focus();
  }
</script>

<Alert class="border-warning/60 bg-warning/10">
  <AlertDescription class="space-y-3 text-foreground">
    <div>
      <div
        bind:this={question}
        id="provider-question"
        tabindex="-1"
        class="text-base font-semibold break-words outline-none"
      >
        {only ? `Ist das „${only.name}“?` : 'Welche Praxis ist das?'}
      </div>
      {explanation}
    </div>
    <div class="flex flex-wrap gap-2" role="group" aria-labelledby="provider-question">
      {#each suggestion.candidates as candidate (candidate.id)}
        <Button
          variant="outline"
          class="h-auto min-h-11 flex-1 whitespace-normal"
          {disabled}
          onclick={() => onAnswer(candidate)}
        >
          {only ? 'Ja' : candidate.name}
        </Button>
      {/each}
      <Button variant="outline" class="min-h-11 flex-1" {disabled} onclick={() => onAnswer(null)}>
        Andere Praxis
      </Button>
    </div>
    {#if demanded}
      <p class="text-sm text-destructive">Bitte zuerst diese Frage beantworten.</p>
    {/if}
  </AlertDescription>
</Alert>

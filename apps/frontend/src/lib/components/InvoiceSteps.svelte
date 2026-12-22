<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The step list of one invoice (docs/architecture.md §5.2): what is done, what is open,
  and a small button where a step can be taken although it is not the next one. The rules
  live in `#lib/utils/invoice-steps.ts`; this component only shows them.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import CheckIcon from '@lucide/svelte/icons/check';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import type { InvoiceAction, InvoiceStep } from '#lib/utils/invoice-steps.js';
  import { REASON_CLASS } from './today-reason.js';

  let {
    steps,
    busy,
    hrefOf,
    onAction,
    clarification,
  }: {
    steps: InvoiceStep[];
    busy: boolean;
    /** Pre-resolved link for an action that has a page of its own. */
    hrefOf: (action: InvoiceAction) => string | undefined;
    onAction: (action: InvoiceAction) => void;
    /** Shown below the Klärung step: the findings and the question to the practice. */
    clarification?: Snippet;
  } = $props();

  function markClass({ done, detail }: InvoiceStep): string {
    if (done) return 'border-success bg-success text-background';
    return detail.tone === 'danger' ? 'border-destructive' : 'border-muted-foreground';
  }
</script>

<Card class="gap-0 py-0">
  <ol>
    {#each steps as step (step.id)}
      <li class="border-b border-border px-4 py-3 last:border-b-0">
        <div class="flex items-center gap-3">
          <span
            class={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-full border-2',
              markClass(step),
            )}
            aria-hidden="true"
          >
            {#if step.done}<CheckIcon class="size-4" />{/if}
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-base font-semibold">{step.title}</p>
            <p class={cn('text-sm first-letter:uppercase', REASON_CLASS[step.detail.tone])}>
              {step.detail.text}
            </p>
          </div>
          {#if step.button}
            {@const { action, label } = step.button}
            {@const href = hrefOf(action)}
            <Button
              variant="ghost"
              class="-mr-2 h-11 px-3 text-primary"
              disabled={busy}
              {href}
              onclick={href ? undefined : () => onAction(action)}
              aria-label={`${label}: ${step.title}`}
            >
              {label}
            </Button>
          {/if}
        </div>
        {#if step.id === 'klaerung'}{@render clarification?.()}{/if}
      </li>
    {/each}
  </ol>
</Card>

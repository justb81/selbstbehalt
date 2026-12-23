<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Lohnt sich Einreichen?" on top of the submission page (docs/architecture.md §5.2): the
  verdict of the Günstigerprüfung in one sentence, with the sum behind it where there is
  something to weigh up. The full year stays on the page of the person.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { formatEur, type InsuredPerson } from '@selbstbehalt/shared';
  import { Card, CardContent } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import type { SubmissionVerdict } from '#lib/utils/submission-verdict.js';

  let {
    verdict,
    insuredPerson,
  }: { verdict: SubmissionVerdict; insuredPerson: InsuredPerson | null } = $props();

  const rowClass = 'flex items-baseline justify-between gap-3 py-1.5';
</script>

<div class="space-y-4">
  <div class="space-y-1.5">
    <h1 class="text-2xl font-bold tracking-tight">{verdict.title}</h1>
    {#if verdict.text}<p class="text-muted-foreground">{verdict.text}</p>{/if}
  </div>
  {#if verdict.calculation}
    {@const { payout, lostRefund, benefit } = verdict.calculation}
    <Card class="py-2">
      <CardContent>
        <dl>
          <div class={rowClass}>
            <dt class="text-muted-foreground">Erstattung nach Selbstbehalt</dt>
            <dd class="tabular-nums">{formatEur(payout)}</dd>
          </div>
          <div class={rowClass}>
            <dt class="text-muted-foreground">Entgehende Rückerstattung</dt>
            <dd class="tabular-nums">{formatEur(-lostRefund)}</dd>
          </div>
          <div class={cn(rowClass, 'border-t border-border pt-2.5 text-base font-semibold')}>
            <dt>{benefit < 0 ? 'Nachteil' : 'Vorteil'}</dt>
            <dd
              class={cn(
                'tabular-nums',
                benefit < 0 ? 'text-warning' : 'text-emerald-700 dark:text-emerald-400',
              )}
            >
              {formatEur(Math.abs(benefit))}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  {/if}
  {#if insuredPerson}
    <p>
      <a
        href={resolve('/family/persons/[id]', { id: insuredPerson.person_id })}
        class="text-sm text-primary underline underline-offset-2"
      >
        Ganzes Jahr ansehen
      </a>
    </p>
  {/if}
</div>

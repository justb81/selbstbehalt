<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Recording that an invoice went to the insurer (docs/architecture.md §5.2): way and day,
  nothing else. The app sends nothing itself. Doubles as the correction of a recorded
  submission (issue #230) while the insurer has not settled it.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { toast } from 'svelte-sonner';
  import {
    SUBMISSION_CHANNEL_LABELS,
    submissionChannelValues,
    toIsoDate,
    todayIso,
    type InvoiceWithPositions,
    type Submission,
    type SubmissionChannel,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';

  let {
    invoice,
    submission = null,
    insurerName = null,
    keep = false,
    invoiceHref,
    onSaved,
  }: {
    invoice: InvoiceWithPositions;
    /** The recorded submission when correcting it. */
    submission?: Submission | null;
    insurerName?: string | null;
    /** The verdict advises against submitting, so keeping is the main button. */
    keep?: boolean;
    /** Pre-resolved link back to the invoice. */
    invoiceHref: string;
    onSaved: () => void | Promise<void>;
  } = $props();

  // A snapshot taken when the form opens.
  let channel = $state<SubmissionChannel>(untrack(() => submission?.submitted_via ?? 'app'));
  let submittedOn = $state(
    untrack(() =>
      submission?.submitted_at ? toIsoDate(new Date(submission.submitted_at)) : todayIso(),
    ),
  );
  let saving = $state(false);
  let error = $state<string | null>(null);

  async function save() {
    saving = true;
    error = null;
    const input = {
      // Only the day is asked for. Noon keeps it the same day in every time zone nearby.
      submitted_at: submittedOn ? new Date(`${submittedOn}T12:00:00`).toISOString() : null,
      submitted_via: channel,
    };
    try {
      if (submission) await api.invoices.updateSubmission(invoice.id, input);
      else {
        await api.invoices.submit(invoice.id, {
          ...input,
          expected_refund: invoice.eligible_amount ?? null,
        });
      }
    } catch (e) {
      saving = false;
      if (!(e instanceof OfflineQueuedError)) {
        error = e instanceof Error ? e.message : 'Die Einreichung konnte nicht gespeichert werden.';
        return;
      }
      // Stored for later — a second click would queue it twice.
      toast(e.message);
    }
    await onSaved();
  }
</script>

<form
  class="space-y-5"
  onsubmit={(e) => {
    e.preventDefault();
    void save();
  }}
>
  {#if !submission}
    <div class="space-y-1">
      <h2 class="text-base font-semibold">
        Beleg an {insurerName ?? 'die Kasse'} schicken
      </h2>
      <p class="text-muted-foreground">
        Wie gewohnt, die App verschickt nichts. Danach hier eintragen:
      </p>
    </div>
  {/if}

  <div class="space-y-2">
    <p id="channel-label" class="text-sm font-medium">Eingereicht über</p>
    <div class="grid max-w-md grid-cols-3 gap-2" role="group" aria-labelledby="channel-label">
      {#each submissionChannelValues as value (value)}
        {@const active = channel === value}
        <Button
          variant="outline"
          class={cn('h-11 text-base', active && 'border-primary bg-primary/10 font-semibold')}
          aria-pressed={active}
          onclick={() => (channel = value)}
        >
          {SUBMISSION_CHANNEL_LABELS[value]}
        </Button>
      {/each}
    </div>
  </div>

  <div class="max-w-md space-y-2">
    <Label for="submitted-on">Eingereicht am</Label>
    <Input id="submitted-on" type="date" class="h-11" required bind:value={submittedOn} />
  </div>

  {#if error}
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  {/if}

  <div class={cn('flex gap-2', stickyActionsClass)}>
    <Button
      variant={keep ? 'default' : 'outline'}
      class={cn('h-12 px-5 text-base sm:h-11', keep && 'flex-1 sm:flex-none')}
      href={invoiceHref}
    >
      {submission ? 'Abbrechen' : 'Behalten'}
    </Button>
    <Button
      type="submit"
      variant={keep ? 'outline' : 'default'}
      class={cn('h-12 px-5 text-base sm:h-11', !keep && 'flex-1 sm:flex-none')}
      disabled={saving}
    >
      {submission ? 'Speichern' : 'Ist eingereicht'}
    </Button>
  </div>
</form>

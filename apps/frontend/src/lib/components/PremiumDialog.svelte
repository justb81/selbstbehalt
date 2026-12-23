<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Neuer Beitrag" and „Beitrag ändern" of one Tarifbaustein (docs/architecture.md §5.2). The
  other entries stay as they are: each year is calculated with the premium of its time.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import {
    premiumHistorySchema,
    type PremiumEntry,
    type TariffComponent,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { DialogContent, DialogHeader, DialogRoot, DialogTitle } from '@selbstbehalt/ui/dialog';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { likelyPremiumStart } from '#lib/utils/new-premiums.js';

  let {
    component,
    entry,
    asOf,
    onSaved,
    onQueued,
    onClose,
  }: {
    component: TariffComponent;
    /** `null` for a new one. */
    entry: PremiumEntry | null;
    asOf: Date;
    onSaved: () => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => entry);
  const others = untrack(() =>
    component.premiums.filter(({ valid_from }) => valid_from !== initial?.valid_from),
  );
  const likely = untrack(() => likelyPremiumStart(asOf));

  let validFrom = $state(
    initial?.valid_from ?? (others.some((o) => o.valid_from === likely) ? '' : likely),
  );
  let amount = $state<number | null>(initial?.monthly_premium ?? null);
  let saving = $state(false);
  let error = $state<string | null>(null);

  async function store(premiums: PremiumEntry[]) {
    saving = true;
    try {
      await api.tariffComponents.update(component.id, { premiums });
      onClose();
      onSaved();
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        // Already stored for later — a second click would queue it twice.
        onClose();
        onQueued(e.message);
        return;
      }
      error = e instanceof Error ? e.message : 'Der Beitrag konnte nicht gespeichert werden.';
    } finally {
      saving = false;
    }
  }

  function save() {
    error = null;
    if (!validFrom || amount === null) {
      error = 'Bitte Datum und Beitrag eingeben.';
      return;
    }
    const history = premiumHistorySchema.safeParse([
      ...others,
      { valid_from: validFrom, monthly_premium: amount },
    ]);
    if (history.success) void store(history.data);
    else error = `${history.error.issues[0]!.message}.`;
  }
</script>

<DialogRoot
  open
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>{initial ? 'Beitrag ändern' : 'Neuer Beitrag'}</DialogTitle>
    </DialogHeader>
    <form
      class="space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div class="space-y-1.5">
        <Label for="premium-from">Gültig ab</Label>
        <Input id="premium-from" type="date" required bind:value={validFrom} class="h-11" />
      </div>
      <div class="space-y-1.5">
        <Label for="premium-amount">Beitrag im Monat (€)</Label>
        <Input
          id="premium-amount"
          type="number"
          inputmode="decimal"
          min="0"
          step="0.01"
          required
          bind:value={amount}
          class="h-11"
        />
      </div>
      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}
      <Button type="submit" class="h-11 w-full" disabled={saving}>Speichern</Button>
      {#if initial && others.length > 0}
        <Button
          variant="ghost"
          class="h-11 w-full text-destructive"
          disabled={saving}
          onclick={() => store(others)}
        >
          Diesen Beitrag löschen
        </Button>
      {/if}
    </form>
  </DialogContent>
</DialogRoot>

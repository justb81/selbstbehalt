<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Versicherung ändern" (docs/architecture.md §5.2): what one contract says about one
  person, apart from the components and the premium refund, which have pages of their own.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { InsuredPerson } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import {
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogRoot,
    DialogTitle,
  } from '@selbstbehalt/ui/dialog';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';

  let {
    insured,
    insurer,
    onSaved,
    onQueued,
    onClose,
  }: {
    insured: InsuredPerson;
    insurer: string;
    onSaved: () => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => insured);
  let kvnr = $state(initial.kvnr ?? '');
  let startDate = $state(initial.start_date ?? '');
  let endDate = $state(initial.end_date ?? '');
  let notes = $state(initial.notes ?? '');
  let saving = $state(false);
  let error = $state<string | null>(null);

  async function save() {
    saving = true;
    error = null;
    try {
      await api.insured.update(initial.id, {
        kvnr: kvnr.trim() || null,
        start_date: startDate || null,
        end_date: endDate || null,
        notes: notes.trim() || null,
      });
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        // Stored for later — a second click would queue it twice.
        onQueued(e.message);
        onClose();
        return;
      }
      error = e instanceof Error ? e.message : 'Speichern fehlgeschlagen.';
    } finally {
      saving = false;
    }
  }
</script>

<DialogRoot open onOpenChange={(open) => !open && onClose()}>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Versicherung ändern</DialogTitle>
      <DialogDescription>{insured.person_name} bei {insurer}</DialogDescription>
    </DialogHeader>
    <form
      class="space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="space-y-1.5">
        <Label for="coverage-kvnr">Versichertennummer</Label>
        <!-- One capital letter + 9 digits: suggest capitals, never autocorrect. -->
        <Input
          id="coverage-kvnr"
          bind:value={kvnr}
          autocapitalize="characters"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
          class="h-11"
        />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <Label for="coverage-start">Versichert seit</Label>
          <Input id="coverage-start" type="date" bind:value={startDate} class="h-11" />
        </div>
        <div class="space-y-1.5">
          <Label for="coverage-end">Versichert bis</Label>
          <Input id="coverage-end" type="date" bind:value={endDate} class="h-11" />
        </div>
      </div>
      <div class="space-y-1.5">
        <Label for="coverage-notes">Notizen</Label>
        <Textarea id="coverage-notes" bind:value={notes} rows={3} />
      </div>
      {#if error}
        <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      {/if}
      <Button type="submit" class="h-12 w-full text-base sm:h-11" disabled={saving}>
        Speichern
      </Button>
    </form>
  </DialogContent>
</DialogRoot>

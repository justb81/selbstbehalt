<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Person ändern" (docs/architecture.md §5.2): name and birth date. What insures them has
  dialogs and pages of its own.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { DialogContent, DialogHeader, DialogRoot, DialogTitle } from '@selbstbehalt/ui/dialog';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import type { FamilyMember } from '#lib/utils/family.js';

  let {
    person,
    onSaved,
    onQueued,
    onClose,
  }: {
    person: Pick<FamilyMember, 'id' | 'name' | 'birthDate'>;
    onSaved: () => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => person);
  let name = $state(initial.name);
  let birthDate = $state(initial.birthDate ?? '');
  let saving = $state(false);
  let error = $state<string | null>(null);

  async function save() {
    error = null;
    if (!name.trim()) {
      error = 'Bitte einen Namen eingeben.';
      return;
    }
    saving = true;
    try {
      await api.persons.update(initial.id, { name: name.trim(), birth_date: birthDate || null });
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
    <DialogHeader><DialogTitle>Person ändern</DialogTitle></DialogHeader>
    <form
      class="space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="space-y-1.5">
        <Label for="person-name">Name</Label>
        <Input id="person-name" bind:value={name} required autocomplete="off" class="h-11" />
      </div>
      <div class="space-y-1.5">
        <Label for="person-birth">Geburtsdatum</Label>
        <Input id="person-birth" type="date" bind:value={birthDate} class="h-11" />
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

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Rechnung ändern" on a paid or submitted invoice (docs/architecture.md §5.2): the practice
  and the notes stay editable, because a misread name is often noticed only later. Says why
  everything else is locked and offers the step that has to be taken back for it.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import type { Invoice, Provider } from '@selbstbehalt/shared';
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
  import { onMount, untrack } from 'svelte';
  import { api } from '#lib/api/index.js';
  import { loadKnownProviders } from '#lib/api/invoice-form-data.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { takeBackLabel, type InvoiceLock, type TakeBackStep } from '#lib/utils/invoice-lock.js';
  import { noteOnProvider } from '#lib/utils/provider-recognition.js';
  import ProviderHint from './ProviderHint.svelte';

  let {
    invoice,
    lock,
    onSaved,
    onQueued,
    onTakeBack,
    onClose,
  }: {
    invoice: Invoice;
    lock: InvoiceLock;
    onSaved: () => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onTakeBack: (step: TakeBackStep) => void;
    onClose: () => void;
  } = $props();

  let name = $state(untrack(() => invoice.provider_name));
  let notes = $state(untrack(() => invoice.notes ?? ''));
  let saving = $state(false);
  let error = $state<string | null>(null);

  let providers = $state.raw<Provider[] | null>(null);
  let rename = $state<boolean | null>(null);
  const current = $derived(providers?.find(({ id }) => id === invoice.provider_id) ?? null);
  onMount(async () => {
    providers = await loadKnownProviders();
  });

  async function save() {
    error = null;
    if (!name.trim()) {
      error = 'Bitte den Namen der Praxis eingeben.';
      return;
    }
    saving = true;
    const note = noteOnProvider(providers ?? [], name, current);
    try {
      await api.invoices.update(invoice.id, {
        provider_name: name.trim(),
        rename_provider: note?.kind === 'rename' ? (rename ?? note.likely) : undefined,
        notes: notes.trim() || null,
      });
      onClose();
      onSaved();
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        // Already stored for later — a second click would queue it twice.
        onClose();
        onQueued(e.message);
        return;
      }
      error = e instanceof Error ? e.message : 'Die Änderung konnte nicht gespeichert werden.';
    } finally {
      saving = false;
    }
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
      <DialogTitle>Rechnung ändern</DialogTitle>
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
        <Label for="invoice-name">Praxis</Label>
        <Input id="invoice-name" bind:value={name} required class="h-11" />
        {#if providers}
          <ProviderHint
            {providers}
            {name}
            {current}
            bind:rename
            disabled={saving}
            onPick={(provider) => (name = provider.name)}
          />
        {/if}
      </div>
      <div class="space-y-1.5">
        <Label for="invoice-notes-text">Notizen</Label>
        <Textarea id="invoice-notes-text" bind:value={notes} rows={3} />
      </div>
      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}
      <Button type="submit" class="h-11 w-full" disabled={saving}>Speichern</Button>
    </form>
    <div class="border-t border-border pt-3">
      <DialogDescription>
        Beträge, Positionen, Person und Datum sind gesperrt, weil die Rechnung {lock.reason} ist.
      </DialogDescription>
      <Button
        variant="link"
        class="h-11 px-0"
        disabled={saving}
        onclick={() => onTakeBack(lock.takeBack)}
      >
        {takeBackLabel(lock.takeBack, invoice.status)}
      </Button>
    </div>
  </DialogContent>
</DialogRoot>

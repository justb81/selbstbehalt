<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Praxis ändern" (docs/architecture.md §5.2): name, kind, how to reach it, and the
  spellings the app has learned, so that a wrong one can be taken away. Giving it the name of
  another practice says that both are the same: they are merged.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import XIcon from '@lucide/svelte/icons/x';
  import {
    PROVIDER_TYPE_LABELS,
    providerTypeValues,
    type Provider,
    type ProviderType,
  } from '@selbstbehalt/shared';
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
  import { loadKnownProviders } from '#lib/api/invoice-form-data.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { completeProvider, findByName } from '#lib/utils/provider-recognition.js';
  import OptionSelect from './OptionSelect.svelte';

  let {
    provider,
    onSaved,
    onMerged,
    onQueued,
    onClose,
  }: {
    provider: Provider;
    onSaved: () => void;
    /** This practice is gone, its invoices belong to `target`. */
    onMerged: (target: Provider) => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => provider);
  let name = $state(initial.name);
  let type = $state<ProviderType | ''>(initial.provider_type ?? '');
  let phone = $state(initial.phone ?? '');
  let email = $state(initial.email ?? '');
  let notes = $state(initial.notes ?? '');
  let aliases = $state.raw(initial.aliases);
  let saving = $state(false);
  let error = $state<string | null>(null);

  /** The other practices; without them the server still refuses a name that is taken. */
  let others = $state.raw<Provider[]>([]);
  onMount(async () => {
    others = ((await loadKnownProviders()) ?? []).filter(({ id }) => id !== initial.id);
  });
  const target = $derived(name.trim() === initial.name ? null : findByName(others, name));
  const similar = $derived(target ? [] : completeProvider(others, name));

  const typeItems = providerTypeValues.map((value) => ({
    value,
    label: PROVIDER_TYPE_LABELS[value],
  }));

  async function save() {
    error = null;
    if (!name.trim()) {
      error = 'Bitte einen Namen eingeben.';
      return;
    }
    saving = true;
    try {
      if (target) {
        const merged = await api.providers.merge(target.id, provider.id);
        onClose();
        onMerged(merged);
        return;
      }
      await api.providers.update(provider.id, {
        name: name.trim(),
        provider_type: type || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
        aliases,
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
  <DialogContent class="max-h-[90dvh] overflow-y-auto">
    <DialogHeader>
      <DialogTitle>Praxis ändern</DialogTitle>
      {#if provider.invoice_count > 0 && !target}
        <DialogDescription>Ein neuer Name gilt auch für die Rechnungen.</DialogDescription>
      {/if}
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
        <Label for="provider-name">Name</Label>
        <Input id="provider-name" bind:value={name} required class="h-11" />
        {#if similar.length > 0}
          <div
            class="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Dieselbe Praxis wie"
          >
            <span class="text-sm text-muted-foreground" aria-hidden="true">
              Dieselbe Praxis wie
            </span>
            {#each similar as other (other.id)}
              <Button
                variant="outline"
                class="h-auto min-h-11 rounded-full px-4 whitespace-normal"
                disabled={saving}
                onclick={() => (name = other.name)}
              >
                {other.name}
              </Button>
            {/each}
          </div>
        {/if}
      </div>
      {#if target}
        <p role="status">
          „{target.name}“ gibt es schon. Beim Zusammenlegen gehen Rechnungen und Notizen dorthin
          über, Telefon und E-Mail nur, wenn sie dort fehlen. „{initial.name}“ bleibt als
          Schreibweise bekannt.
        </p>
      {:else}
        <div class="space-y-1.5">
          <Label for="provider-type">Art</Label>
          <OptionSelect
            id="provider-type"
            value={type}
            onValueChange={(value) => (type = value as ProviderType | '')}
            items={typeItems}
            placeholder="Nicht angegeben"
            triggerClass="w-full data-[size=default]:h-11"
          />
        </div>
        <div class="space-y-1.5">
          <Label for="provider-phone">Telefon</Label>
          <Input
            id="provider-phone"
            type="tel"
            bind:value={phone}
            autocomplete="off"
            class="h-11"
          />
        </div>
        <div class="space-y-1.5">
          <Label for="provider-email">E-Mail</Label>
          <Input
            id="provider-email"
            type="email"
            bind:value={email}
            autocomplete="off"
            class="h-11"
          />
        </div>
        <div class="space-y-1.5">
          <Label for="provider-notes">Notizen</Label>
          <Textarea id="provider-notes" bind:value={notes} rows={2} />
        </div>
        {#if aliases.length > 0}
          <div class="space-y-1.5" role="group" aria-labelledby="provider-aliases">
            <p id="provider-aliases" class="text-sm font-medium">Gemerkte Schreibweisen</p>
            <ul>
              {#each aliases as alias (alias)}
                <li class="flex items-center justify-between gap-2">
                  <span class="min-w-0 break-words">{alias}</span>
                  <Button
                    variant="ghost"
                    class="size-11 shrink-0"
                    aria-label={`${alias} vergessen`}
                    disabled={saving}
                    onclick={() => (aliases = aliases.filter((other) => other !== alias))}
                  >
                    <XIcon class="size-5" />
                  </Button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}
      {/if}
      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}
      <Button type="submit" class="h-11 w-full" disabled={saving}>
        {target ? 'Zusammenlegen' : 'Speichern'}
      </Button>
    </form>
  </DialogContent>
</DialogRoot>

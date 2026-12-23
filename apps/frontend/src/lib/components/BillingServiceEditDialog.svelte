<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Abrechnungsstelle ändern" (docs/architecture.md §5.2): name and how to reach it. Giving it
  the name of another one says that both are the same: they are merged.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    billingServiceUpdateSchema,
    providerNameKey,
    type BillingService,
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
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { webAddress } from '#lib/utils/contact-links.js';

  let {
    service,
    onSaved,
    onMerged,
    onQueued,
    onClose,
  }: {
    service: BillingService;
    onSaved: () => void;
    /** This one is gone, its invoices belong to `target`. */
    onMerged: (target: BillingService) => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => service);
  let name = $state(initial.name);
  let phone = $state(initial.phone ?? '');
  let portal = $state(initial.portal_url ?? '');
  let notes = $state(initial.notes ?? '');
  let saving = $state(false);
  let error = $state<string | null>(null);

  /** The others; without them the server still refuses a name that is taken. */
  let others = $state.raw<BillingService[]>([]);
  onMount(async () => {
    try {
      others = (await api.billingServices.list()).filter(({ id }) => id !== initial.id);
    } catch {
      // Only merging needs them.
    }
  });
  const target = $derived(
    others.find((other) => providerNameKey(other.name) === providerNameKey(name)),
  );

  async function save() {
    error = null;
    const changes = billingServiceUpdateSchema.safeParse({
      name,
      phone: phone.trim() || null,
      portal_url: portal.trim() ? webAddress(portal) : null,
      notes: notes.trim() || null,
    });
    if (!changes.success) {
      error = changes.error.issues[0]!.message;
      return;
    }
    saving = true;
    try {
      if (target) {
        const merged = await api.billingServices.merge(target.id, service.id);
        onClose();
        onMerged(merged);
        return;
      }
      await api.billingServices.update(service.id, changes.data);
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
      <DialogTitle>Abrechnungsstelle ändern</DialogTitle>
      {#if service.invoice_count > 0 && !target}
        <DialogDescription>
          Ein neuer Name gilt auch für die Überweisungen dorthin.
        </DialogDescription>
      {/if}
    </DialogHeader>
    <form
      class="min-w-0 space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="space-y-1.5">
        <Label for="service-name">Name</Label>
        <Input id="service-name" bind:value={name} required maxlength={70} class="h-11" />
      </div>
      {#if target}
        <p role="status">
          „{target.name}“ gibt es schon. Beim Zusammenlegen gehen Rechnungen und Notizen dorthin
          über, Telefon und Kundenportal nur, wenn sie dort fehlen.
        </p>
      {:else}
        <div class="space-y-1.5">
          <Label for="service-phone">Telefon</Label>
          <Input id="service-phone" type="tel" bind:value={phone} autocomplete="off" class="h-11" />
        </div>
        <div class="space-y-1.5">
          <Label for="service-portal">Kundenportal</Label>
          <Input
            id="service-portal"
            type="url"
            bind:value={portal}
            autocomplete="off"
            autocapitalize="none"
            spellcheck={false}
            placeholder="portal.beispiel.de"
            class="h-11"
          />
        </div>
        <div class="space-y-1.5">
          <Label for="service-notes">Notizen</Label>
          <Textarea id="service-notes" bind:value={notes} rows={2} />
        </div>
        {#if others.length > 0}
          <div class="space-y-1.5" role="group" aria-labelledby="service-merge">
            <p id="service-merge" class="text-sm font-medium">Doppelt? Zusammenlegen mit</p>
            <div class="flex flex-wrap gap-2">
              {#each others as other (other.id)}
                <Button
                  variant="outline"
                  class="h-auto min-h-11 max-w-full rounded-full px-4 wrap-anywhere whitespace-normal"
                  disabled={saving}
                  onclick={() => (name = other.name)}
                >
                  {other.name}
                </Button>
              {/each}
            </div>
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

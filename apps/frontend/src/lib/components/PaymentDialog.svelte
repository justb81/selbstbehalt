<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Wann bezahlt?" on the start page (docs/architecture.md §5.2): marks one invoice as
  bezahlt without leaving the task list. The Zahlungsdatum may lie in the future for a
  Terminüberweisung (issue #288), hence the hint below the field.

  Rendered only while open; the parent unmounts it through `onClose`. `offerSubmission` adds
  „weiter zum Einreichen", the usual next step of the same invoice.
-->
<script lang="ts">
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { formatEur, todayIso, type Invoice } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import {
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogRoot,
    DialogTitle,
  } from '@selbstbehalt/ui/dialog';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';

  let {
    invoice,
    offerSubmission = false,
    onSaved,
    onQueued,
    onClose,
  }: {
    invoice: Invoice;
    /** Submitting is a sensible next step for this invoice. */
    offerSubmission?: boolean;
    onSaved: (updated: Invoice, thenSubmit: boolean) => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  let paidOn = $state(todayIso());
  let saving = $state(false);
  let error = $state<string | null>(null);

  async function save(thenSubmit: boolean) {
    saving = true;
    error = null;
    try {
      const updated = await api.invoices.changePayment(invoice.id, {
        status: 'bezahlt',
        paid_on: paidOn || null,
      });
      onClose();
      onSaved(updated, thenSubmit);
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        // Already stored for later — a second click would queue it twice.
        onClose();
        onQueued(e.message);
        return;
      }
      error = e instanceof Error ? e.message : 'Die Zahlung konnte nicht gespeichert werden.';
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
      <DialogTitle>Wann bezahlt?</DialogTitle>
      <DialogDescription>
        {invoice.provider_name}, {formatEur(invoice.total_amount)}
      </DialogDescription>
    </DialogHeader>
    <form
      class="space-y-4"
      onsubmit={(e) => {
        e.preventDefault();
        void save(offerSubmission);
      }}
    >
      <div class="space-y-1.5">
        <Label for="paid-on">Zahlungsdatum</Label>
        <Input
          id="paid-on"
          type="date"
          bind:value={paidOn}
          class="h-11"
          aria-describedby="paid-on-hint"
        />
        <p id="paid-on-hint" class="text-sm text-muted-foreground">
          Überweisung terminiert? Dann den Tag eintragen, an dem sie ausgeführt wird.
        </p>
      </div>

      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}

      <DialogFooter>
        {#if offerSubmission}
          <Button variant="outline" class="h-11" disabled={saving} onclick={() => save(false)}>
            Nur speichern
          </Button>
          <Button type="submit" class="h-11" disabled={saving}>
            Speichern, weiter zum Einreichen
          </Button>
        {:else}
          <Button type="submit" class="h-11" disabled={saving}>Speichern</Button>
        {/if}
      </DialogFooter>
    </form>
  </DialogContent>
</DialogRoot>

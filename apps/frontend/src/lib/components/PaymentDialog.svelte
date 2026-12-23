<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Paying an invoice from the start page or the invoice (docs/architecture.md §5.2). With a
  known IBAN it starts with the transfer as a GiroCode („Überweisen") and then asks for the
  day („Wann bezahlt?"); without one it asks for the day at once and offers to enter the
  IBAN. The Zahlungsdatum may lie in the future for a Terminüberweisung (issue #288).

  Rendered only while open; the parent unmounts it through `onClose`. `offerSubmission` adds
  „weiter zum Einreichen", the usual next step of the same invoice.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { api } from '#lib/api/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import {
    formatEur,
    isValidIban,
    normalizeIban,
    todayIso,
    type Invoice,
  } from '@selbstbehalt/shared';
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
  import {
    checkAccount,
    compactTransfer,
    defaultReference,
    knownAccounts,
    transferOf,
    type TransferData,
  } from '#lib/utils/transfer.js';
  import { recogniseTransfer } from '#lib/utils/transfer-recognition.js';
  import TransferCode, { type PayeeContact } from './TransferCode.svelte';
  import TransferFields from './TransferFields.svelte';

  let {
    invoice,
    offerSubmission = false,
    onSaved,
    onTransferChanged,
    onQueued,
    onClose,
  }: {
    invoice: Invoice;
    /** Submitting is a sensible next step for this invoice. */
    offerSubmission?: boolean;
    onSaved: (updated: Invoice, thenSubmit: boolean) => void;
    /** IBAN, payee or reference were changed; the dialog stays open. */
    onTransferChanged: (updated: Invoice) => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  type View = 'transfer' | 'fields' | 'date';
  const TITLES: Record<View, string> = {
    transfer: 'Überweisen',
    fields: 'Überweisungsdaten',
    date: 'Wann bezahlt?',
  };

  /** The invoice with the transfer data entered here. */
  let current = $state.raw(untrack(() => invoice));
  let view = $state<View>(untrack(() => (invoice.iban ? 'transfer' : 'date')));
  let title = $state<HTMLElement | null>(null);
  let paidOn = $state(todayIso());
  let saving = $state(false);
  let error = $state<string | null>(null);

  const transfer = $derived(transferOf(current));

  // ---- Has the money gone there before? ----
  /** `undefined` while loading, `null` = could not be loaded. */
  let invoices = $state.raw<Invoice[] | null | undefined>(undefined);
  let contact = $state.raw<PayeeContact | null>(null);
  const check = $derived(invoices ? checkAccount(current, invoices) : invoices);

  async function load<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch {
      return null;
    }
  }
  onMount(async () => {
    invoices = await load(() => api.invoices.list());
  });

  /** Whom to ask about a new account: who collects the money, else the practice. */
  async function findContact({ billing_service_id, provider_id }: Invoice) {
    const service =
      billing_service_id && (await load(() => api.billingServices.get(billing_service_id)));
    if (service && service.phone) return { who: 'Abrechnungsstelle', phone: service.phone };
    const practice = provider_id && (await load(() => api.providers.get(provider_id)));
    return practice && practice.phone ? { who: 'Praxis', phone: practice.phone } : null;
  }
  $effect(() => {
    if (check?.kind !== 'changed') return;
    const asked = current;
    void findContact(asked).then((found) => {
      if (asked === current) contact = found;
    });
  });

  // ---- Transfer data ----
  let fields = $state<TransferFields | null>(null);
  let draft = $state.raw<TransferData>({ iban: null, payee_name: null, payment_reference: null });
  let draftIsRead = $state(false);

  async function show(next: View) {
    error = null;
    view = next;
    await tick();
    // The button that was pressed is gone.
    title?.focus();
  }

  function editTransfer() {
    const { iban, payee_name = null, payment_reference = null } = current;
    const read =
      !iban && current.ocr_raw
        ? recogniseTransfer(current.ocr_raw, knownAccounts(invoices ?? []))
        : null;
    draft = read
      ? {
          iban: read.iban ?? read.misread,
          payee_name: payee_name ?? read.payee_name,
          payment_reference: payment_reference ?? read.payment_reference,
        }
      : { iban: iban ?? null, payee_name, payment_reference };
    draftIsRead = !!draft.iban && !iban;
    void show('fields');
  }

  async function saveTransfer() {
    error = null;
    const iban = normalizeIban(draft.iban ?? '');
    if (!iban) {
      error = 'Bitte die IBAN eingeben.';
      return;
    }
    if (!fields?.demandValid() || !isValidIban(iban)) return;
    const changes = compactTransfer(
      { ...draft, iban },
      { providerName: current.provider_name, invoiceNumber: current.invoice_number ?? null },
    );
    saving = true;
    try {
      const updated = await api.invoices.update(current.id, changes);
      current = { ...current, ...updated };
      onTransferChanged(updated);
    } catch (e) {
      if (!(e instanceof OfflineQueuedError)) {
        error = e instanceof Error ? e.message : 'Die Daten konnten nicht gespeichert werden.';
        return;
      }
      // Stored for later, and enough to pay with right now.
      current = { ...current, ...changes, billing_service_id: null };
      onQueued(e.message);
    } finally {
      saving = false;
    }
    await show('transfer');
  }

  // ---- Payment ----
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

{#snippet problem()}
  {#if error}
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  {/if}
{/snippet}

<DialogRoot
  open
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <DialogContent class="max-h-[90dvh] overflow-y-auto">
    <DialogHeader>
      <DialogTitle bind:ref={title} tabindex={-1} class="outline-none">{TITLES[view]}</DialogTitle>
      <DialogDescription>
        {current.provider_name}, {formatEur(current.total_amount)}
      </DialogDescription>
    </DialogHeader>
    {#if view === 'transfer' && transfer}
      <TransferCode
        {transfer}
        {check}
        {contact}
        onEdit={editTransfer}
        onDone={() => void show('date')}
      />
    {:else if view === 'fields'}
      <form
        class="space-y-4"
        novalidate
        onsubmit={(e) => {
          e.preventDefault();
          void saveTransfer();
        }}
      >
        {#if draftIsRead}
          <p class="text-sm text-muted-foreground">
            Aus dem Text der Rechnung gelesen. Bitte vergleichen.
          </p>
        {/if}
        <TransferFields
          bind:this={fields}
          bind:value={draft}
          practice={current.provider_name}
          reference={defaultReference(current.invoice_number, current.invoice_date)}
          disabled={saving}
        />
        {@render problem()}
        <DialogFooter>
          <Button
            variant="outline"
            class="h-11"
            disabled={saving}
            onclick={() => show(current.iban ? 'transfer' : 'date')}
          >
            Zurück
          </Button>
          <Button type="submit" class="h-11" disabled={saving}>Speichern</Button>
        </DialogFooter>
      </form>
    {:else}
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

        {@render problem()}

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
      {#if !current.iban}
        <div class="border-t border-border pt-3">
          <p class="text-sm text-muted-foreground">
            Noch nicht überwiesen? Mit der IBAN macht die App daraus einen GiroCode für deine
            Bank-App.
          </p>
          <Button
            variant="link"
            class="h-11 px-0"
            disabled={saving || invoices === undefined}
            onclick={editTransfer}
          >
            IBAN eingeben
          </Button>
        </div>
      {/if}
    {/if}
  </DialogContent>
</DialogRoot>

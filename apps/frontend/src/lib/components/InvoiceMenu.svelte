<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The ⋯ menu of the invoice page (docs/architecture.md §5.2): taking steps back and
  deleting. Kept out of the step list, because it is needed rarely and by mistake never.
  What destroys entered data asks first.
-->
<script lang="ts">
  import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
  import { isInvoiceLocked, type Invoice } from '@selbstbehalt/shared';
  import { buttonVariants } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { takeBackLabel, type TakeBackStep } from '#lib/utils/invoice-lock.js';
  import ConfirmDialog from './ConfirmDialog.svelte';

  let {
    invoice,
    busy,
    onRun,
    onChanged,
    onDeleted,
  }: {
    invoice: Invoice;
    busy: boolean;
    /** Runs a status change; the page announces the result or shows the error. */
    onRun: (change: () => Promise<unknown>, done: string) => Promise<void>;
    /** Something changed on the server; `done` says what. */
    onChanged: (done: string) => Promise<void>;
    onDeleted: () => void | Promise<void>;
  } = $props();

  const status = $derived(invoice.status);

  const PAYMENT_REVERTED = 'Zahlung zurückgenommen.';
  const revertPayment = () => api.invoices.changePayment(invoice.id, { status: 'offen' });

  /** Takes back the step that locks the invoice, asked for outside the menu. */
  export function takeBack(step: TakeBackStep) {
    if (step === 'payment') void onRun(revertPayment, PAYMENT_REVERTED);
    else askToDelete('submission');
  }

  /** Steps that only flip a status and can simply be taken again. */
  const takeBacks = $derived.by(() => {
    const { id } = invoice;
    return [
      status.review === 'geprüft' &&
        !isInvoiceLocked(status) && {
          label: 'Prüfung zurücknehmen',
          change: () => api.invoices.changeReview(id, { status: 'neu' }),
          done: 'Prüfung zurückgenommen.',
        },
      status.clarification === 'in_klärung' && {
        label: 'Rückfrage zurücknehmen',
        change: () => api.invoices.changeClarification(id, { status: 'keine_rückfrage' }),
        done: 'Rückfrage zurückgenommen.',
      },
      status.payment === 'bezahlt' && {
        label: takeBackLabel('payment', status),
        change: revertPayment,
        done: PAYMENT_REVERTED,
      },
    ].filter((entry) => entry !== false);
  });

  let confirmOpen = $state(false);
  /** What the dialog is about; kept while it closes, so its text does not change. */
  let confirming = $state<'submission' | 'invoice'>('invoice');
  let deleting = $state(false);
  let error = $state<string | null>(null);

  const deletion = $derived(
    confirming === 'invoice'
      ? {
          title: 'Rechnung löschen?',
          description: `Die Rechnung von ${invoice.provider_name} wird mit allen Positionen und Einträgen gelöscht.`,
        }
      : status.submission === 'erstattet'
        ? {
            title: 'Abrechnung löschen?',
            description:
              'Die anerkannten Beträge werden gelöscht. Die Rechnung gilt danach wieder als eingereicht.',
          }
        : {
            title: 'Einreichung löschen?',
            description:
              'Weg und Datum werden gelöscht. Die Rechnung gilt danach als nicht eingereicht.',
          },
  );

  function askToDelete(what: typeof confirming) {
    confirming = what;
    confirmOpen = true;
  }

  async function confirmDeletion() {
    deleting = true;
    error = null;
    try {
      if (confirming === 'invoice') {
        await api.invoices.remove(invoice.id);
        confirmOpen = false;
        await onDeleted();
      } else {
        const done =
          status.submission === 'erstattet' ? 'Abrechnung gelöscht.' : 'Einreichung gelöscht.';
        await api.invoices.revertSubmission(invoice.id, {});
        confirmOpen = false;
        await onChanged(done);
      }
    } catch (e) {
      error = e instanceof Error ? e.message : 'Löschen fehlgeschlagen.';
    } finally {
      deleting = false;
    }
  }

  const itemClass = 'min-h-11 px-3 text-base sm:min-h-9 sm:text-sm';
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger
    class={cn(buttonVariants({ variant: 'ghost' }), 'size-11')}
    aria-label="Weitere Aktionen"
    disabled={busy}
  >
    <EllipsisIcon class="size-5" />
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="min-w-60">
    {#each takeBacks as { label, change, done } (label)}
      <DropdownMenu.Item class={itemClass} onSelect={() => void onRun(change, done)}>
        {label}
      </DropdownMenu.Item>
    {/each}
    {#if status.submission !== 'nicht_eingereicht'}
      <DropdownMenu.Item class={itemClass} onSelect={() => askToDelete('submission')}>
        {takeBackLabel('submission', status)}
      </DropdownMenu.Item>
    {/if}
    {#if takeBacks.length > 0 || status.submission !== 'nicht_eingereicht'}
      <DropdownMenu.Separator />
    {/if}
    <DropdownMenu.Item
      variant="destructive"
      class={itemClass}
      onSelect={() => askToDelete('invoice')}
    >
      Rechnung löschen
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>

<ConfirmDialog
  bind:open={confirmOpen}
  bind:error
  title={deletion.title}
  description={deletion.description}
  busy={deleting}
  onConfirm={confirmDeletion}
/>

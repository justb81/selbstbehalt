<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Abrechnung eintragen" (docs/architecture.md §5.2): the one amount the insurer
  recognised for this invoice, prefilled with what the tariff promises. It is asked for
  before the Selbstbehalt, also when nothing is transferred; what reaches the account is
  shown, never entered. An itemised statement can be entered line by line instead.

  Doubles as the correction of a stored statement. Rows, sum and distribution live in
  `#lib/utils/refund-rows.ts`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { toast } from 'svelte-sonner';
  import { formatEur, roundCents, todayIso } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card, CardContent } from '@selbstbehalt/ui/card';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { Progress } from '@selbstbehalt/ui/progress';
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import type { InvoiceContext } from '#lib/api/invoice-context.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { buildRefundRows, refundTotal, spreadRefund } from '#lib/utils/refund-rows.js';
  import { previewSettlement } from '#lib/utils/settlement-preview.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';

  let {
    context,
    invoiceHref,
    onSaved,
  }: {
    context: InvoiceContext;
    /** Pre-resolved link back to the invoice. */
    invoiceHref: string;
    onSaved: () => void | Promise<void>;
  } = $props();

  // The form is a snapshot taken when it opens.
  const { invoice, submission, insuredPerson, history } = untrack(() => context);
  const isCorrection = invoice.status.submission === 'erstattet';
  const charged = roundCents(invoice.positions.reduce((sum, p) => sum + p.charged_amount, 0));
  /** What the tariff promises, `null` when that is unknown for a position. */
  const expected = invoice.positions.every((p) => p.eligible_amount != null)
    ? roundCents(invoice.positions.reduce((sum, p) => sum + (p.eligible_amount ?? 0), 0))
    : null;
  // The stored date could not be read: saving would replace it with a guess (#396).
  const dateUnknown = isCorrection && submission === undefined;

  let rows = $state(buildRefundRows(invoice, isCorrection ? 'edit' : 'create'));
  let total = $state<number | null>(untrack(() => refundTotal(rows)));
  let byPosition = $state(false);
  let refundDate = $state((isCorrection && submission?.refund_date) || todayIso());
  let note = $state('');
  let saving = $state(false);
  let error = $state<string | null>(null);

  /** The amount to save; `null` while a field is empty, which is not the same as 0. */
  const amount = $derived.by(() => {
    if (!byPosition) return total;
    return rows.every((row) => row.refund_amount != null) ? refundTotal(rows) : null;
  });
  const refunds = $derived(byPosition || amount === null ? rows : spreadRefund(rows, amount));

  const hint = $derived.by((): { text: string; warn: boolean } | null => {
    if (amount === null) return null;
    if (amount > charged) return { text: 'Das ist mehr als der Rechnungsbetrag.', warn: true };
    if (amount === 0)
      return { text: 'Bei 0 € gilt die Rechnung als komplett abgelehnt.', warn: true };
    if (expected === null || amount === expected) return null;
    const difference = formatEur(Math.abs(roundCents(amount - expected)));
    return amount < expected
      ? { text: `${difference} weniger als erwartet`, warn: true }
      : { text: `${difference} mehr als erwartet`, warn: false };
  });

  // A correction may sit between other statements; only the server knows their order.
  const preview = $derived(
    !isCorrection && insuredPerson && history && amount !== null
      ? previewSettlement({
          invoice,
          refunds,
          history,
          selfRetention: insuredPerson.self_retention,
        })
      : null,
  );
  const refundStays = $derived(
    preview !== null &&
      preview.deductibleUsed < (insuredPerson?.self_retention ?? 0) &&
      insuredPerson?.bre_structure != null,
  );

  function toggleByPosition() {
    if (byPosition) total = amount ?? refundTotal(rows);
    else rows = spreadRefund(rows, total ?? 0);
    byPosition = !byPosition;
  }

  function reject() {
    byPosition = false;
    total = 0;
  }

  async function save() {
    if (amount === null) return;
    saving = true;
    error = null;
    try {
      await api.invoices.refund(invoice.id, {
        positions: refunds.map(({ id, refund_amount }) => ({ id, refund_amount })),
        refund_date: refundDate || null,
        ...(isCorrection ? {} : { note: note.trim() || null }),
      });
    } catch (e) {
      saving = false;
      if (!(e instanceof OfflineQueuedError)) {
        error = e instanceof Error ? e.message : 'Die Abrechnung konnte nicht gespeichert werden.';
        return;
      }
      // Stored for later — a second click would queue it twice.
      toast(e.message);
    }
    await onSaved();
  }

  const linkButtonClass = '-ml-3 h-11 px-3 text-base text-primary';
</script>

<form
  class="max-w-xl space-y-5"
  onsubmit={(e) => {
    e.preventDefault();
    void save();
  }}
>
  <div class="space-y-2">
    <Label for="refund-total" class="text-base">Von der Kasse anerkannt (€)</Label>
    {#if byPosition}
      <p id="refund-total" class="text-2xl font-semibold tabular-nums">{formatEur(amount)}</p>
    {:else}
      <Input
        id="refund-total"
        type="number"
        inputmode="decimal"
        min="0"
        step="0.01"
        required
        bind:value={total}
        class="h-14 text-2xl font-semibold tabular-nums md:text-2xl"
        aria-describedby="refund-hint"
      />
    {/if}
    <div id="refund-hint" class="space-y-1 text-sm">
      {#if hint}
        <p class={cn(hint.warn ? 'font-medium text-warning' : 'text-muted-foreground')}>
          {hint.text}
        </p>
      {/if}
      <p class="text-muted-foreground">
        Auch wenn sie ihn vom Selbstbehalt abzieht, statt ihn auszuzahlen.
      </p>
    </div>
  </div>

  {#if byPosition}
    <ul class="divide-y divide-border rounded-xl border border-border">
      {#each rows as row, i (row.id)}
        <li class="flex items-center gap-3 px-4 py-3">
          <Label for={`refund-${row.id}`} class="block min-w-0 flex-1 space-y-0.5 font-normal">
            <span class="block text-base break-words">
              <span class="font-semibold">{row.goae_number}</span>
              {row.description ?? ''}
            </span>
            <span class="block text-sm text-muted-foreground tabular-nums">
              von {formatEur(row.charged_amount)}
            </span>
          </Label>
          <Input
            id={`refund-${row.id}`}
            type="number"
            inputmode="decimal"
            min="0"
            step="0.01"
            required
            bind:value={rows[i]!.refund_amount}
            class="h-11 w-28 text-right tabular-nums"
          />
        </li>
      {/each}
    </ul>
  {/if}

  {#if preview}
    {@const { credited, paidOut, year, deductibleUsed } = preview}
    {@const selfRetention = insuredPerson?.self_retention ?? 0}
    <Card class="py-3">
      <CardContent class="space-y-3">
        <dl class="space-y-2" aria-live="polite">
          <div class="flex items-baseline justify-between gap-3">
            <dt class="text-muted-foreground">Davon vom Selbstbehalt abgezogen</dt>
            <dd class="tabular-nums">{formatEur(credited)}</dd>
          </div>
          <div
            class="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-base font-semibold"
          >
            <dt>Kommt aufs Konto</dt>
            <dd class="tabular-nums">{formatEur(paidOut)}</dd>
          </div>
        </dl>
        {#if selfRetention > 0}
          <div class="space-y-1.5">
            <p class="flex justify-between gap-3 text-sm text-muted-foreground tabular-nums">
              <span>Selbstbehalt {year}</span>
              <span>{formatEur(deductibleUsed)} von {formatEur(selfRetention)}</span>
            </p>
            <!-- Decorative: the line above says the same. -->
            <Progress
              class="h-1.5"
              value={(deductibleUsed / selfRetention) * 100}
              aria-hidden="true"
            />
          </div>
        {/if}
      </CardContent>
    </Card>
    {#if refundStays}
      <p class="text-sm text-muted-foreground">
        Die Rückerstattung bleibt erhalten, solange der Selbstbehalt nicht überschritten ist.
      </p>
    {/if}
  {/if}

  <div class="space-y-2">
    <Label for="refund-date">Abrechnung vom</Label>
    <Input
      id="refund-date"
      type="date"
      class="h-11"
      required
      disabled={dateUnknown}
      bind:value={refundDate}
    />
  </div>

  {#if !isCorrection}
    <div class="space-y-2">
      <Label for="refund-note">Notiz (optional)</Label>
      <Textarea id="refund-note" bind:value={note} rows={2} />
    </div>
  {/if}

  <div class="flex flex-col items-start">
    {#if amount !== 0}
      <Button variant="ghost" class={linkButtonClass} onclick={reject}>
        Wurde komplett abgelehnt
      </Button>
    {/if}
    {#if rows.length > 1}
      <Button variant="ghost" class={linkButtonClass} onclick={toggleByPosition}>
        {byPosition ? 'Nur einen Betrag eintragen' : 'Je Position eintragen'}
      </Button>
    {/if}
  </div>

  {#if error}
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  {/if}

  <div class={cn('flex gap-2', stickyActionsClass)}>
    <Button variant="outline" class="h-12 px-5 text-base sm:h-11" href={invoiceHref}>
      Abbrechen
    </Button>
    <Button
      type="submit"
      class="h-12 flex-1 px-5 text-base sm:h-11 sm:flex-none"
      disabled={saving || dateUnknown}
    >
      Speichern
    </Button>
  </div>
</form>

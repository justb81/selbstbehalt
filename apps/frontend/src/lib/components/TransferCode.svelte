<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The transfer as a GiroCode (docs/architecture.md §5.2): to be scanned from a computer, or
  handed to the bank app as a picture on a phone, which cannot scan its own screen. Where a
  bank app reads no code, the data can be copied one by one.

  A new account at a known practice is asked about before the code shows up: forged invoices
  change exactly this line.
-->
<script lang="ts" module>
  /** Whose number it is, and the number as it was entered. */
  export interface PayeeContact {
    who: string;
    phone: string;
  }
</script>

<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check';
  import CopyIcon from '@lucide/svelte/icons/copy';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import PhoneIcon from '@lucide/svelte/icons/phone';
  import { formatEur, formatIban } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Skeleton } from '#lib/components/ui/skeleton/index.js';
  import { phoneHref } from '#lib/utils/contact-links.js';
  import { copyShownText } from '#lib/utils/copy-text.js';
  import {
    canSharePicture,
    giroCodeModules,
    giroCodePicture,
    modulesPath,
  } from '#lib/utils/giro-code.js';
  import type { AccountCheck, Transfer } from '#lib/utils/transfer.js';

  let {
    transfer,
    check,
    contact = null,
    onEdit,
    onDone,
  }: {
    transfer: Transfer;
    /** `undefined` while it is being checked, `null` when it cannot be. */
    check: AccountCheck | null | undefined;
    /** Whom to ask about a new account. */
    contact?: PayeeContact | null;
    onEdit: () => void;
    onDone: () => void;
  } = $props();

  /** The new account the user has said yes to. */
  let confirmedIban = $state<string | null>(null);
  let copying = $state(false);
  let shared = $state(false);
  let feedback = $state('');

  const changed = $derived(
    check?.kind === 'changed' && confirmedIban !== transfer.iban ? check : null,
  );
  const modules = $derived(giroCodeModules(transfer));
  const canShare = canSharePicture();

  const rows = $derived([
    { label: 'Empfänger', shown: transfer.payee, value: transfer.payee },
    { label: 'IBAN', shown: formatIban(transfer.iban), value: transfer.iban },
    {
      label: 'Betrag',
      shown: formatEur(transfer.amount),
      value: transfer.amount.toFixed(2).replace('.', ','),
    },
    { label: 'Verwendungszweck', shown: transfer.reference, value: transfer.reference },
  ]);
  const shownIn: Record<string, HTMLElement | null> = $state({});

  function toggleCopying() {
    copying = !copying;
    feedback = '';
  }

  async function copy({ label, value }: { label: string; value: string }) {
    const element = shownIn[label];
    if (!element) return;
    feedback = (await copyShownText(element, value))
      ? `${label} kopiert.`
      : 'Kopieren nicht möglich. Der Text ist markiert, bitte selbst kopieren.';
  }

  async function share() {
    try {
      await navigator.share({ files: [giroCodePicture(modules)] });
      shared = true;
    } catch {
      // Closing the share sheet rejects as well — nothing to report.
    }
  }

  function save() {
    const picture = giroCodePicture(modules);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(picture);
    link.download = picture.name;
    link.click();
    URL.revokeObjectURL(link.href);
    feedback = 'Bild gesichert. Öffne es in deiner Bank-App.';
  }
</script>

{#snippet accountNote()}
  <p class="flex items-start gap-1.5 text-sm text-muted-foreground">
    {#if check?.kind === 'used'}
      <CheckIcon class="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
      Dorthin hast du schon überwiesen.
    {:else if check?.kind === 'first'}
      Erste Überweisung dorthin. Vergleiche die IBAN mit der Rechnung.
    {:else if check === null}
      Vergleiche die IBAN mit der Rechnung.
    {/if}
  </p>
{/snippet}

{#snippet dataRows()}
  <dl class="divide-y divide-border rounded-lg border border-border">
    {#each rows as row (row.label)}
      <div class="relative py-1.5 pr-14 pl-3">
        <dt class="text-sm text-muted-foreground">{row.label}</dt>
        <dd class="font-medium break-words tabular-nums">
          <span bind:this={shownIn[row.label]}>{row.shown}</span>
          <Button
            variant="ghost"
            size="icon"
            class="absolute inset-y-0 right-1 my-auto size-11 text-primary"
            aria-label={`${row.label} kopieren`}
            onclick={() => copy(row)}
          >
            <CopyIcon class="size-5" />
          </Button>
        </dd>
      </div>
    {/each}
  </dl>
{/snippet}

<!-- The dialog is a grid: without `min-w-0` a long name would widen it past the screen. -->
<div class="min-w-0 space-y-4">
  {#if check === undefined}
    <Skeleton class="mx-auto size-56 rounded-lg" />
    <p class="text-center text-sm text-muted-foreground" role="status">IBAN wird geprüft …</p>
  {:else if changed}
    <Alert class="border-warning/60 bg-warning/10">
      <AlertDescription class="space-y-3 text-foreground">
        <div>
          <p id="account-question" class="text-base font-semibold">Die IBAN ist neu</p>
          Bisher ging das Geld an
          <span class="whitespace-nowrap tabular-nums">{formatIban(changed.previous)}</span>. Frag
          im Zweifel nach, am besten unter einer Nummer, die du schon kennst.
        </div>
        <div class="flex flex-wrap gap-2" role="group" aria-labelledby="account-question">
          <Button
            variant="outline"
            class="h-11 flex-1"
            onclick={() => (confirmedIban = transfer.iban)}
          >
            Stimmt so
          </Button>
          {#if contact}
            <Button
              href={phoneHref(contact.phone)}
              variant="outline"
              class="h-11 flex-1 no-underline!"
              aria-label={`${contact.who} anrufen, ${contact.phone}`}
            >
              <PhoneIcon aria-hidden="true" />
              Anrufen
            </Button>
          {/if}
          <Button variant="outline" class="h-11 flex-1" onclick={onEdit}>Ändern</Button>
        </div>
      </AlertDescription>
    </Alert>
    {@render dataRows()}
  {:else}
    {#if copying}
      {@render dataRows()}
      {@render accountNote()}
    {:else}
      <div class="mx-auto size-56 overflow-hidden rounded-lg border border-border bg-white">
        <svg
          viewBox={`0 0 ${modules.length} ${modules.length}`}
          class="size-full text-black"
          shape-rendering="crispEdges"
          role="img"
          aria-label="GiroCode"
        >
          <path d={modulesPath(modules)} fill="currentColor" />
        </svg>
      </div>
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="font-semibold break-words">{transfer.payee}</p>
          <p class="break-words tabular-nums">
            {formatEur(transfer.amount)} · {transfer.reference}
          </p>
          <p class="tabular-nums">{formatIban(transfer.iban)}</p>
          {@render accountNote()}
        </div>
        <Button
          variant="ghost"
          size="icon"
          class="-mt-2 size-11 shrink-0 text-muted-foreground"
          aria-label="Überweisungsdaten ändern"
          onclick={onEdit}
        >
          <PencilIcon class="size-5" />
        </Button>
      </div>
      {#if canShare}
        <Button
          variant={shared ? 'outline' : 'default'}
          class="h-12 w-full text-base"
          onclick={share}
        >
          An Bank-App teilen
        </Button>
      {:else}
        <p class="hidden text-sm sm:block">Scanne den Code mit der Bank-App auf deinem Handy.</p>
      {/if}
    {/if}
    <div class="flex gap-2">
      {#if !copying}
        <Button variant="outline" class="h-11 flex-1" onclick={save}>Bild sichern</Button>
      {/if}
      <Button variant="outline" class="h-11 flex-1" onclick={toggleCopying}>
        {copying ? 'GiroCode zeigen' : 'Daten kopieren'}
      </Button>
    </div>
  {/if}
  <p class="text-sm text-muted-foreground empty:hidden" role="status">{feedback}</p>
  {#if check !== undefined && !changed}
    <Button
      variant={canShare && !shared && !copying ? 'outline' : 'default'}
      class="h-12 w-full text-base"
      onclick={onDone}
    >
      Ist überwiesen
    </Button>
  {/if}
</div>

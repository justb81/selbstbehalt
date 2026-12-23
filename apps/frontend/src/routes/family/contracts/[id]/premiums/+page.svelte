<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Neue Beiträge" (docs/architecture.md §5.2): the yearly letter of the insurer, entered for
  everyone on the contract at once. The premiums so far stay as history.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { toast } from 'svelte-sonner';
  import {
    TARIFF_COMPONENT_SHORT_LABELS,
    formatEur,
    insuredPersonLabel,
    roundCents,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card, CardContent } from '@selbstbehalt/ui/card';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { likelyPremiumStart, premiumGroups, type PremiumRow } from '#lib/utils/new-premiums.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';

  const family = getFamily();
  const contractId = $derived(page.params.id as string);
  const contractHref = $derived(resolve('/family/contracts/[id]', { id: contractId }));

  const contract = $derived(family.contracts?.find(({ id }) => id === contractId));
  const persons = $derived(
    (family.insuredPersons ?? []).filter(({ contract_id }) => contract_id === contractId),
  );

  $effect(() => {
    if (contract) setBreadcrumbEntity(contract.id, contract.insurer_name);
  });

  let validFrom = $state(likelyPremiumStart(family.asOf));
  /** What was typed per component, `null` for an emptied field; the others show what is stored. */
  const typed: Record<string, number | null> = $state({});
  let saving = $state(false);
  let error = $state<string | null>(null);

  const groups = $derived(validFrom ? premiumGroups(persons, validFrom) : []);
  const rows = $derived(groups.flatMap((group) => group.rows));
  const amountOf = ({ component, stored }: PremiumRow): number | null =>
    component.id in typed ? typed[component.id]! : stored;
  const sum = (of: PremiumRow[], amount: (row: PremiumRow) => number | null) =>
    roundCents(of.reduce((total, row) => total + (amount(row) ?? 0), 0));

  const total = $derived(sum(rows, amountOf));
  const difference = $derived(roundCents(total - sum(rows, ({ before }) => before)));

  async function save() {
    error = null;
    if (!validFrom) {
      error = 'Bitte eingeben, ab wann die Beiträge gelten.';
      return;
    }
    const premiums = [];
    for (const row of rows) {
      const monthly_premium = amountOf(row);
      if (monthly_premium === null) {
        error = 'Bitte jeden Beitrag eingeben. Ein beitragsfreier Baustein hat 0 €.';
        return;
      }
      // What is stored already needs no entry of its own.
      if (monthly_premium !== row.stored) {
        premiums.push({ component_id: row.component.id, monthly_premium });
      }
    }
    if (premiums.length === 0) {
      error = 'Alle Beiträge sind wie bisher. Es gibt nichts zu speichern.';
      return;
    }
    saving = true;
    try {
      await api.contracts.setPremiums(contractId, { valid_from: validFrom, premiums });
      await family.load();
      toast.success('Neue Beiträge gespeichert.');
    } catch (e) {
      saving = false;
      if (!(e instanceof OfflineQueuedError)) {
        error = e instanceof Error ? e.message : 'Die Beiträge konnten nicht gespeichert werden.';
        return;
      }
      // Stored for later — a second click would queue it twice.
      toast(e.message);
    }
    await goto(contractHref);
  }
</script>

<svelte:head><title>Neue Beiträge · selbstbehalt</title></svelte:head>

<div class="space-y-6">
  <div class="space-y-1">
    <h1 class="text-2xl font-bold tracking-tight">Neue Beiträge</h1>
    {#if contract}<p class="text-muted-foreground">{contract.insurer_name}</p>{/if}
  </div>

  {#if !contract}
    <ErrorState message="Diesen Vertrag gibt es nicht mehr." onRetry={() => family.load()} />
  {:else if persons.length === 0}
    <EmptyState message="In diesem Vertrag ist noch niemand versichert.">
      {#snippet action()}<Button href={contractHref}>Zum Vertrag</Button>{/snippet}
    </EmptyState>
  {:else}
    <form
      class="space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="space-y-1.5">
        <Label for="premiums-from">Gültig ab</Label>
        <Input
          id="premiums-from"
          type="date"
          required
          bind:value={validFrom}
          class="h-11 sm:max-w-xs"
        />
      </div>

      {#each groups as { person, rows: ofPerson } (person.id)}
        <Card class="py-3">
          <CardContent class="space-y-3 px-4">
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="text-base font-semibold break-words">{insuredPersonLabel(person)}</h2>
              <span class="text-muted-foreground tabular-nums">
                {formatEur(sum(ofPerson, amountOf))}
              </span>
            </div>
            {#each ofPerson as row (row.component.id)}
              {@const fieldId = `premium-${row.component.id}`}
              <div class="flex items-center gap-3">
                <Label for={fieldId} class="block min-w-0 flex-1 space-y-0.5 font-normal">
                  <span class="block text-base">
                    {TARIFF_COMPONENT_SHORT_LABELS[row.component.kind]}
                    <span class="sr-only">für {insuredPersonLabel(person)}</span>
                  </span>
                  <span class="block text-sm text-muted-foreground tabular-nums">
                    bisher {formatEur(row.before)}
                  </span>
                </Label>
                <Input
                  id={fieldId}
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="0.01"
                  required
                  bind:value={() => amountOf(row), (value) => (typed[row.component.id] = value)}
                  class="h-11 w-32 text-right tabular-nums"
                />
              </div>
            {/each}
          </CardContent>
        </Card>
      {/each}

      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}

      <div class={cn('space-y-2', stickyActionsClass)}>
        <p class="flex items-baseline gap-3 pt-1 font-semibold" aria-live="polite">
          <span class="flex-1">Im Monat</span>
          {#if difference !== 0}
            <span class="text-sm font-normal text-muted-foreground tabular-nums">
              {formatEur(Math.abs(difference))}
              {difference > 0 ? 'mehr' : 'weniger'}
            </span>
          {/if}
          <span class="text-lg tabular-nums">{formatEur(total)}</span>
        </p>
        <div class="flex gap-2">
          <Button variant="outline" class="h-12 px-5 text-base sm:h-11" href={contractHref}>
            Abbrechen
          </Button>
          <Button
            type="submit"
            class="h-12 flex-1 px-5 text-base sm:h-11 sm:flex-none"
            disabled={saving}
          >
            Speichern
          </Button>
        </div>
      </div>
    </form>
  {/if}
</div>

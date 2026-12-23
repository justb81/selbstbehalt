<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One contract (docs/architecture.md §5.2): its number, who holds it, who is insured with it
  and what that costs together. What insures a person is on the page of that person.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import { toast } from 'svelte-sonner';
  import {
    CONTRACT_TYPE_LABELS,
    formatDate,
    formatEur,
    monthlyPremiumAt,
  } from '@selbstbehalt/shared';
  import { Button, buttonVariants } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import ContractEditDialog from '#lib/components/ContractEditDialog.svelte';
  import CopyRow from '#lib/components/CopyRow.svelte';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import InsuredPersonForm from '#lib/components/InsuredPersonForm.svelte';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { monthlyPremiumOf } from '#lib/utils/family.js';
  import { count } from '#lib/utils/today-tasks.js';

  const family = getFamily();
  const contractId = $derived(page.params.id as string);
  const contract = $derived(family.contracts?.find(({ id }) => id === contractId));
  const holder = $derived(
    family.members.find(({ id }) => id === contract?.policyholder_id)?.name ?? '—',
  );
  /** Everyone insured with it, each with the cover it gives them. */
  const insured = $derived(
    family.members.flatMap(({ id, name, coverages }) =>
      coverages
        .filter((cover) => cover.contract.id === contractId)
        .map((cover) => ({ personId: id, name, cover })),
    ),
  );
  const total = $derived(
    monthlyPremiumOf(
      insured.map(({ cover }) => cover),
      family.asOf,
    ),
  );

  $effect(() => {
    if (contract) setBreadcrumbEntity(contract.id, contract.insurer_name);
  });

  let editing = $state(false);
  let adding = $state(false);
  let addButton = $state<HTMLElement | null>(null);

  async function saved(message: string) {
    await family.load();
    toast.success(message);
  }

  async function closeForm() {
    adding = false;
    await tick();
    addButton?.focus();
  }

  let confirmOpen = $state(false);
  let deleting = $state(false);
  let deleteError = $state<string | null>(null);

  async function remove() {
    deleting = true;
    deleteError = null;
    try {
      await api.contracts.remove(contractId);
      confirmOpen = false;
      await goto(resolve('/family'), { replaceState: true });
      await family.load();
    } catch (e) {
      deleteError = e instanceof Error ? e.message : 'Löschen fehlgeschlagen.';
    } finally {
      deleting = false;
    }
  }
</script>

<svelte:head>
  <title>{contract ? `${contract.insurer_name} · Vertrag` : 'Vertrag'} · selbstbehalt</title>
</svelte:head>

<div class="min-w-0 space-y-6">
  {#if !contract}
    <h1 class="text-2xl font-bold tracking-tight">Vertrag</h1>
    <ErrorState message="Diesen Vertrag gibt es nicht mehr." onRetry={() => family.load()} />
  {:else}
    <div class="space-y-1">
      <div class="flex items-start gap-1">
        <h1 class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words">
          {contract.insurer_name}
        </h1>
        <Button
          variant="ghost"
          class="size-11"
          aria-label="Vertrag ändern"
          onclick={() => (editing = true)}
        >
          <PencilIcon class="size-5" />
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            class={cn(buttonVariants({ variant: 'ghost' }), 'size-11')}
            aria-label="Weitere Aktionen"
          >
            <EllipsisIcon class="size-5" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="min-w-60">
            <DropdownMenu.Item
              variant="destructive"
              class="min-h-11 px-3 text-base sm:min-h-9 sm:text-sm"
              onSelect={() => (confirmOpen = true)}
            >
              Vertrag löschen
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
      <p class="text-muted-foreground">
        {CONTRACT_TYPE_LABELS[contract.type]} seit {formatDate(
          contract.start_date,
        )}{contract.end_date ? ` bis ${formatDate(contract.end_date)}` : ''}
      </p>
    </div>

    <Card class="gap-0 py-0">
      <dl>
        {#if contract.contract_number}
          <CopyRow label="Vertragsnummer" value={contract.contract_number} />
        {/if}
        <div class="px-4 py-2">
          <dt class="text-sm text-muted-foreground">Versicherungsnehmer</dt>
          <dd class="font-medium break-words">{holder}</dd>
        </div>
      </dl>
    </Card>

    {#if contract.notes}
      <p class="break-words whitespace-pre-line text-muted-foreground">{contract.notes}</p>
    {/if}

    <section class="space-y-3" aria-labelledby="contract-insured">
      <h2 id="contract-insured" class="text-base font-semibold">Versichert</h2>
      {#if insured.length === 0}
        <EmptyState compact message="In diesem Vertrag ist noch niemand versichert." />
      {:else}
        <Card class="gap-0 overflow-hidden py-0">
          <ul>
            {#each insured as { personId, name, cover } (cover.insured.id)}
              <li class="border-b border-border">
                <a
                  href={resolve('/family/persons/[id]', { id: personId })}
                  class="flex min-h-14 items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block text-base font-semibold break-words">{name}</span>
                    <span class="block text-sm text-muted-foreground">
                      {cover.ended
                        ? `Beendet am ${formatDate(cover.end)}`
                        : count(cover.insured.components.length, 'Baustein', 'Bausteine')}
                    </span>
                  </span>
                  {#if !cover.ended}
                    <span class="shrink-0 text-muted-foreground tabular-nums">
                      {formatEur(monthlyPremiumAt(cover.insured.components, family.asOf))}
                    </span>
                  {/if}
                  <ChevronRightIcon
                    class="size-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </a>
              </li>
            {/each}
          </ul>
          <p class="flex justify-between gap-3 py-3 pr-12 pl-4 text-base font-semibold">
            Im Monat <span class="tabular-nums">{formatEur(total)}</span>
          </p>
        </Card>
        <Button
          variant="outline"
          class="h-12 w-full text-base sm:h-11 sm:w-auto"
          href={resolve('/family/contracts/[id]/premiums', { id: contractId })}
        >
          Neue Beiträge eintragen
        </Button>
      {/if}

      {#if adding}
        <InsuredPersonForm
          {contract}
          persons={family.persons ?? []}
          onsaved={async () => {
            await closeForm();
            await saved('Person aufgenommen.');
          }}
          oncancel={closeForm}
        />
      {:else}
        <Button
          bind:ref={addButton}
          variant="ghost"
          class="-ml-3 h-11 px-3 text-primary"
          onclick={() => (adding = true)}
        >
          + Person aufnehmen
        </Button>
      {/if}
    </section>
  {/if}
</div>

{#if editing && contract}
  <ContractEditDialog
    bind:open={editing}
    {contract}
    onsaved={() => void saved('Vertrag geändert.')}
  />
{/if}
<ConfirmDialog
  bind:open={confirmOpen}
  bind:error={deleteError}
  title="Vertrag löschen?"
  description={`Der Vertrag mit ${contract?.insurer_name ?? 'der Kasse'} wird mit allen Bausteinen und Rechnungen der Versicherten gelöscht. Die Personen bleiben in der Familie.`}
  busy={deleting}
  onConfirm={remove}
/>

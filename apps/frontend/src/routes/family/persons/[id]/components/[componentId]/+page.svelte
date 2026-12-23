<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One Tarifbaustein (docs/architecture.md §5.2): tariff, Selbstbehalt, benefits and the
  history of its premium. The premium refund is not here, it belongs to the whole cover.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import { toast } from 'svelte-sonner';
  import {
    TARIFF_COMPONENT_LABELS,
    formatDate,
    formatEur,
    paysInvoices,
    premiumEntryAt,
    todayIso,
    type PremiumEntry,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import PremiumDialog from '#lib/components/PremiumDialog.svelte';
  import TariffComponentDialog from '#lib/components/TariffComponentDialog.svelte';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { findComponent } from '#lib/utils/family.js';
  import { count } from '#lib/utils/today-tasks.js';

  const family = getFamily();
  const { asOf } = family;
  const personId = $derived(page.params.id as string);
  const componentId = $derived(page.params.componentId as string);
  const context = $derived(findComponent(family.members, personId, componentId));

  const component = $derived(context?.component);
  const title = $derived(component ? TARIFF_COMPONENT_LABELS[component.kind] : 'Baustein');

  $effect(() => {
    if (context) setBreadcrumbEntity(personId, context.person.name, title);
  });

  const premiumState = (entry: PremiumEntry) => {
    if (entry.valid_from > todayIso(asOf)) return 'Kommt noch';
    return component && entry === premiumEntryAt(component.premiums, asOf) ? 'Gilt jetzt' : null;
  };

  let editing = $state(false);
  /** The entry in the dialog, `'new'` for another one. */
  let premium = $state.raw<PremiumEntry | 'new' | null>(null);
  let confirmOpen = $state(false);
  let deleting = $state(false);
  let deleteError = $state<string | null>(null);

  async function saved(message: string) {
    await family.load();
    toast.success(message);
  }

  async function remove() {
    deleting = true;
    deleteError = null;
    try {
      await api.tariffComponents.remove(componentId);
      confirmOpen = false;
      // The page of what is gone must not be what "back" leads to.
      await goto(resolve('/family/persons/[id]', { id: personId }), { replaceState: true });
      await family.load();
    } catch (e) {
      deleteError = e instanceof Error ? e.message : 'Löschen fehlgeschlagen.';
    } finally {
      deleting = false;
    }
  }
</script>

<svelte:head><title>{title} · selbstbehalt</title></svelte:head>

{#snippet fact(label: string, value: string)}
  <div class="flex min-h-13 items-center justify-between gap-4 border-b border-border px-4 py-3">
    <dt class="font-semibold">{label}</dt>
    <dd class="min-w-0 text-right break-words text-muted-foreground tabular-nums">{value}</dd>
  </div>
{/snippet}

<div class="min-w-0 space-y-6">
  {#if !context || !component}
    <h1 class="text-2xl font-bold tracking-tight">Baustein</h1>
    <ErrorState message="Diesen Baustein gibt es nicht mehr." onRetry={() => family.load()} />
  {:else}
    {@const areas = component.included_benefits?.benefits.length ?? 0}
    {@const missing = paysInvoices(component.kind) && !component.included_benefits}
    <div class="space-y-1">
      <div class="flex items-start gap-1">
        <h1 class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words">{title}</h1>
        <Button
          variant="ghost"
          class="size-11"
          aria-label="Baustein ändern"
          onclick={() => (editing = true)}
        >
          <PencilIcon class="size-5" />
        </Button>
      </div>
      <p class="text-muted-foreground">
        {context.person.name} · {context.cover.contract.insurer_name}
      </p>
    </div>

    <div class="space-y-2">
      <Card class="gap-0 py-0">
        <dl>
          {@render fact('Tarif', component.tariff_name ?? 'nicht angegeben')}
          {@render fact(
            'Selbstbehalt',
            component.self_retention > 0
              ? `${formatEur(component.self_retention)} im Jahr`
              : 'keiner',
          )}
          {#if component.start_date}
            {@render fact('Versichert seit', formatDate(component.start_date))}
          {/if}
        </dl>
        <a
          href={resolve('/family/persons/[id]/components/[componentId]/benefits', {
            id: personId,
            componentId,
          })}
          class="flex min-h-13 items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        >
          <span class="flex-1 font-semibold">Leistungen</span>
          <span class={cn('text-muted-foreground', missing && 'text-warning')}>
            {areas > 0 ? count(areas, 'Bereich', 'Bereiche') : missing ? 'fehlen noch' : 'keine'}
          </span>
          <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </a>
      </Card>
      <p class="text-sm text-muted-foreground">
        {component.bre_relevant
          ? 'Zählt für die Beitragsrückerstattung.'
          : 'Zählt nicht für die Beitragsrückerstattung.'}
      </p>
    </div>

    <section class="space-y-2" aria-labelledby="component-premiums">
      <h2 id="component-premiums" class="text-base font-semibold">Beitrag im Monat</h2>
      <Card class="gap-0 py-0">
        <ul>
          {#each component.premiums.toReversed() as entry (entry.valid_from)}
            {@const state = premiumState(entry)}
            <li
              class={cn(
                'flex min-h-14 items-center gap-2 border-b border-border py-1 pr-1 pl-4 last:border-b-0',
                state === 'Gilt jetzt' && 'font-semibold',
              )}
            >
              <span class="min-w-0 flex-1 tabular-nums">
                ab {formatDate(entry.valid_from)}
                {#if state}
                  <span class="block text-sm font-normal text-muted-foreground">{state}</span>
                {/if}
              </span>
              <span class="tabular-nums">{formatEur(entry.monthly_premium)}</span>
              <Button
                variant="ghost"
                size="icon"
                class="size-11 shrink-0 text-muted-foreground"
                aria-label={`Beitrag ab ${formatDate(entry.valid_from)} ändern`}
                onclick={() => (premium = entry)}
              >
                <PencilIcon class="size-5" />
              </Button>
            </li>
          {/each}
        </ul>
      </Card>
      <p class="text-sm text-muted-foreground">
        Jedes Jahr rechnet mit dem Beitrag, der damals galt.
      </p>
      <Button variant="outline" class="h-11" onclick={() => (premium = 'new')}>
        Neuer Beitrag
      </Button>
    </section>

    {#if context.cover.insured.components.length > 1}
      <Button variant="outline" class="h-11" onclick={() => (confirmOpen = true)}>
        Baustein löschen
      </Button>
    {/if}
  {/if}
</div>

{#if editing && context}
  <TariffComponentDialog
    person={context.cover.insured}
    component={context.component}
    onSaved={() => void saved('Baustein geändert.')}
    onQueued={(message) => toast(message)}
    onClose={() => (editing = false)}
  />
{/if}
{#if premium && component}
  <PremiumDialog
    {component}
    entry={premium === 'new' ? null : premium}
    {asOf}
    onSaved={() => void saved('Beitrag gespeichert.')}
    onQueued={(message) => toast(message)}
    onClose={() => (premium = null)}
  />
{/if}
<ConfirmDialog
  bind:open={confirmOpen}
  bind:error={deleteError}
  title="Baustein löschen?"
  description="Tarif, Beiträge und Leistungen dieses Bausteins werden gelöscht. Rechnungen bleiben erhalten."
  busy={deleting}
  onConfirm={remove}
/>

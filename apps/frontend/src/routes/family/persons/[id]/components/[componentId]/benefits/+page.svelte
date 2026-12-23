<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Leistungen" of one Tarifbaustein (docs/architecture.md §5.2): what it reimburses per
  Leistungsbereich, the basis of every estimate (§8.4). Each area has a page of its own. Who
  is insured alike can take over the whole list.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import CopyIcon from '@lucide/svelte/icons/copy';
  import { toast } from 'svelte-sonner';
  import {
    BENEFIT_CATEGORY_LABELS,
    TARIFF_COMPONENT_LABELS,
    benefitCategoryValues,
    paysInvoices,
    type BenefitCategory,
    type IncludedBenefits,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card } from '@selbstbehalt/ui/card';
  import { api } from '#lib/api/index.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import {
    benefitFor,
    conditionsLabel,
    counterparts,
    rateLabel,
    sameBenefits,
    type Counterpart,
  } from '#lib/utils/benefit-form.js';
  import { findComponent } from '#lib/utils/family.js';

  const family = getFamily();
  const personId = $derived(page.params.id as string);
  const componentId = $derived(page.params.componentId as string);
  const context = $derived(findComponent(family.members, personId, componentId));

  $effect(() => {
    if (!context) return;
    const { person, component } = context;
    setBreadcrumbEntity(personId, person.name, TARIFF_COMPONENT_LABELS[component.kind]);
  });

  const benefits = $derived(context?.component.included_benefits ?? null);
  const insured = $derived(
    benefitCategoryValues.flatMap((category) => benefitFor(benefits, category) ?? []),
  );
  /** Areas another component of the same cover pays for. Only one of them can. */
  const elsewhere = $derived(
    (context?.cover.insured.components ?? [])
      .filter(({ id }) => id !== componentId)
      .flatMap((component) =>
        (component.included_benefits?.benefits ?? []).map(({ category }) => ({
          category,
          component,
        })),
      ),
  );
  const missing = $derived(
    benefitCategoryValues.filter(
      (category) =>
        !benefitFor(benefits, category) && !elsewhere.some((e) => e.category === category),
    ),
  );

  const areaHref = (category: BenefitCategory, component = componentId) =>
    resolve('/family/persons/[id]/components/[componentId]/benefits/[category]', {
      id: personId,
      componentId: component,
      category,
    });

  /** Only the kind that says nothing about itself can turn out to pay no invoice. */
  const mayPayNothing = $derived(!benefits && context?.component.kind === 'sonstiges');

  // ---- Taking over from someone who is insured alike ----
  const others = $derived(context ? counterparts(family.members, context) : []);
  let replacing = $state.raw<Counterpart | null>(null);
  let confirmOpen = $state(false);
  let saving = $state(false);
  let saveError = $state<string | null>(null);

  async function save(id: string, included_benefits: IncludedBenefits | null, message: string) {
    saving = true;
    saveError = null;
    try {
      await api.tariffComponents.update(id, { included_benefits });
      await family.load();
      toast.success(message);
      confirmOpen = false;
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        family.patchComponent(id, { included_benefits });
        toast(e.message);
        confirmOpen = false;
      } else {
        saveError = e instanceof Error ? e.message : 'Speichern fehlgeschlagen.';
      }
    } finally {
      saving = false;
    }
  }

  const give = ({ person, component }: Counterpart) =>
    save(component.id, benefits, `Auf ${person.shortName} übertragen.`);

  function askToGive(other: Counterpart) {
    if (!other.component.included_benefits) return void give(other);
    replacing = other;
    confirmOpen = true;
  }

  const rowClass =
    'flex min-h-13 items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset';
</script>

<svelte:head><title>Leistungen · selbstbehalt</title></svelte:head>

<div class="min-w-0 space-y-6">
  <div class="space-y-1">
    <h1 class="pt-1.5 text-2xl font-bold tracking-tight">Leistungen</h1>
    {#if context}
      <p class="text-muted-foreground">
        {TARIFF_COMPONENT_LABELS[context.component.kind]} · {context.person.name}
      </p>
    {/if}
  </div>

  {#if !context}
    <ErrorState message="Diesen Baustein gibt es nicht mehr." onRetry={() => family.load()} />
  {:else}
    {#if insured.length > 0}
      <div class="space-y-2">
        <Card class="gap-0 overflow-hidden py-0">
          <ul aria-label="Versicherte Bereiche">
            {#each insured as benefit (benefit.category)}
              {@const conditions = conditionsLabel(benefit)}
              <li class="border-b border-border last:border-b-0">
                <a href={areaHref(benefit.category)} class={rowClass}>
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold">
                      {BENEFIT_CATEGORY_LABELS[benefit.category]}
                    </span>
                    {#if conditions}
                      <span class="block text-sm text-muted-foreground">{conditions}</span>
                    {/if}
                  </span>
                  <span class="shrink-0 text-muted-foreground tabular-nums">
                    {rateLabel(benefit)}
                  </span>
                  <ChevronRightIcon
                    class="size-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </a>
              </li>
            {/each}
          </ul>
        </Card>
        <p class="text-sm text-muted-foreground">
          So viel erstattet der Tarif.
          {#if context.component.self_retention > 0}Der Selbstbehalt geht davon noch ab.{/if}
        </p>
      </div>
    {:else}
      <p>
        {#if benefits}
          Dieser Baustein zahlt keine Rechnungen.
        {:else if paysInvoices(context.component.kind)}
          Noch nichts eingetragen. Solange kann die App nicht ausrechnen, was erstattet wird.
        {:else}
          Dieser Baustein zahlt in der Regel keine Arztrechnungen. Du musst hier nichts eintragen.
        {/if}
      </p>
    {/if}

    {#if missing.length > 0}
      <section class="space-y-2" aria-labelledby="benefits-missing">
        <h2 id="benefits-missing" class="text-base font-semibold">
          {insured.length > 0 ? 'Nicht versichert' : 'Was zahlt der Tarif?'}
        </h2>
        <ul class="flex flex-wrap gap-2">
          {#each missing as category (category)}
            <li>
              <Button variant="outline" class="h-11 px-4" href={areaHref(category)}>
                + {BENEFIT_CATEGORY_LABELS[category]}
              </Button>
            </li>
          {/each}
        </ul>
        {#if insured.length > 0}
          <p class="text-sm text-muted-foreground">
            Dafür rechnet die App mit 0 €. Tippe an, was der Tarif doch enthält.
          </p>
        {/if}
      </section>
    {/if}

    {#if elsewhere.length > 0}
      <section class="space-y-2" aria-labelledby="benefits-elsewhere">
        <h2 id="benefits-elsewhere" class="text-base font-semibold">In anderen Bausteinen</h2>
        <Card class="gap-0 overflow-hidden py-0">
          <ul>
            {#each elsewhere as { category, component } (category)}
              <li class="border-b border-border last:border-b-0">
                <a href={areaHref(category, component.id)} class={rowClass}>
                  <span class="min-w-0 flex-1 font-semibold">
                    {BENEFIT_CATEGORY_LABELS[category]}
                  </span>
                  <span class="min-w-0 text-right text-muted-foreground">
                    {TARIFF_COMPONENT_LABELS[component.kind]}
                  </span>
                  <ChevronRightIcon
                    class="size-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </a>
              </li>
            {/each}
          </ul>
        </Card>
      </section>
    {/if}

    <div class="flex flex-col items-start gap-2 empty:hidden">
      {#if mayPayNothing}
        <Button
          variant="outline"
          class="h-11 px-4"
          disabled={saving}
          onclick={() => save(componentId, { benefits: [] }, 'Gespeichert.')}
        >
          Zahlt keine Rechnungen
        </Button>
      {/if}
      {#each others as other (other.component.id)}
        {@const { person, component } = other}
        {#if benefits && sameBenefits(benefits, component.included_benefits)}
          <p class="text-sm text-muted-foreground">{person.shortName} hat dieselben Leistungen.</p>
        {:else if benefits}
          <Button
            variant="outline"
            class="h-11 px-4"
            disabled={saving}
            onclick={() => askToGive(other)}
          >
            <CopyIcon class="size-5" />
            Auf {person.shortName} übertragen
          </Button>
        {:else if component.included_benefits}
          <Button
            variant="outline"
            class="h-11 px-4"
            disabled={saving}
            onclick={() =>
              save(
                componentId,
                component.included_benefits ?? null,
                `Von ${person.shortName} übernommen.`,
              )}
          >
            <CopyIcon class="size-5" />
            Von {person.shortName} übernehmen
          </Button>
        {/if}
      {/each}
    </div>
    {#if saveError && !confirmOpen}
      <ErrorState message={saveError} />
    {/if}
  {/if}
</div>

{#if replacing}
  {@const { person } = replacing}
  <ConfirmDialog
    bind:open={confirmOpen}
    bind:error={saveError}
    title={`Leistungen von ${person.shortName} ersetzen?`}
    description={`Was bei ${person.shortName} eingetragen ist, geht dabei verloren.`}
    confirmLabel="Ja, ersetzen"
    busyLabel="Wird übertragen …"
    busy={saving}
    onConfirm={() => replacing && give(replacing)}
  />
{/if}

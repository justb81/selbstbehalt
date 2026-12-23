<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One Leistungsbereich of a Tarifbaustein (docs/architecture.md §5.2): what it pays, or that
  it is not insured after all.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Trash2Icon from '@lucide/svelte/icons/trash-2';
  import { toast } from 'svelte-sonner';
  import {
    BENEFIT_CATEGORY_LABELS,
    TARIFF_COMPONENT_LABELS,
    benefitCategoryValues,
    type IncludedBenefit,
  } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { api } from '#lib/api/index.js';
  import BenefitAreaForm from '#lib/components/BenefitAreaForm.svelte';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { benefitFor, withBenefit } from '#lib/utils/benefit-form.js';
  import { findComponent } from '#lib/utils/family.js';

  const family = getFamily();
  const personId = $derived(page.params.id as string);
  const componentId = $derived(page.params.componentId as string);
  const listHref = $derived(
    resolve('/family/persons/[id]/components/[componentId]/benefits', {
      id: personId,
      componentId,
    }),
  );
  const context = $derived(findComponent(family.members, personId, componentId));
  const category = $derived(benefitCategoryValues.find((value) => value === page.params.category));
  const title = $derived(category ? BENEFIT_CATEGORY_LABELS[category] : 'Leistungsbereich');
  const benefit = $derived(category && benefitFor(context?.component.included_benefits, category));

  $effect(() => {
    if (!context) return;
    const { person, component } = context;
    setBreadcrumbEntity(personId, person.name, TARIFF_COMPONENT_LABELS[component.kind]);
  });

  let saving = $state(false);
  let error = $state<string | null>(null);
  let confirmOpen = $state(false);
  let deleteError = $state<string | null>(null);

  /** Replaces this area, or takes it out with `null`. Returns why that failed. */
  async function store(next: IncludedBenefit | null): Promise<string | null> {
    if (!context || !category) return null;
    const included_benefits = withBenefit(context.component.included_benefits, category, next);
    saving = true;
    try {
      await api.tariffComponents.update(componentId, { included_benefits });
      await family.load();
      toast.success(next ? `${title} gespeichert.` : `${title} entfernt.`);
    } catch (e) {
      if (!(e instanceof OfflineQueuedError)) {
        return e instanceof Error ? e.message : 'Speichern fehlgeschlagen.';
      }
      // Stored for later — a second click would queue it twice.
      family.patchComponent(componentId, { included_benefits });
      toast(e.message);
    } finally {
      saving = false;
    }
    confirmOpen = false;
    await goto(listHref);
    return null;
  }
</script>

<svelte:head><title>{title} · selbstbehalt</title></svelte:head>

<div class="space-y-6">
  <div class="max-w-xl space-y-1">
    <div class="flex items-start gap-1">
      <h1 class="min-w-0 flex-1 pt-1.5 text-2xl font-bold tracking-tight break-words">{title}</h1>
      {#if benefit}
        <Button
          variant="ghost"
          class="size-11"
          aria-label="Bereich entfernen"
          onclick={() => (confirmOpen = true)}
        >
          <Trash2Icon class="size-5" />
        </Button>
      {/if}
    </div>
    {#if context}
      <p class="text-muted-foreground">
        {TARIFF_COMPONENT_LABELS[context.component.kind]} · {context.person.name}
      </p>
    {/if}
  </div>

  {#if !context}
    <ErrorState message="Diesen Baustein gibt es nicht mehr." onRetry={() => family.load()} />
  {:else if !category}
    <ErrorState message="Diesen Leistungsbereich gibt es nicht." />
  {:else}
    {#key category}
      <BenefitAreaForm
        {category}
        {benefit}
        start={context.component.start_date ?? context.cover.insured.start_date ?? null}
        birthDate={context.person.birthDate}
        asOf={family.asOf}
        hasDeductible={context.component.self_retention > 0}
        withBeihilfe={context.cover.contract.type === 'beihilfe' || !!benefit?.beihilfe_satz}
        {saving}
        {error}
        cancelHref={listHref}
        onSave={async (next) => {
          error = null;
          error = await store(next);
        }}
      />
    {/key}
  {/if}
</div>

<ConfirmDialog
  bind:open={confirmOpen}
  bind:error={deleteError}
  title={`${title} entfernen?`}
  description="Der Bereich gilt dann als nicht versichert, und die App rechnet dafür mit 0 €."
  confirmLabel="Ja, entfernen"
  busyLabel="Wird entfernt …"
  busy={saving}
  onConfirm={async () => {
    deleteError = await store(null);
  }}
/>

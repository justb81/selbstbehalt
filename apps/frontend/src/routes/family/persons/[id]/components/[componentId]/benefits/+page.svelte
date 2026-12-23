<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Leistungen" of one Tarifbaustein (docs/architecture.md §5.2): what it reimburses per area,
  the basis of every estimate (§8.4).
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { toast } from 'svelte-sonner';
  import { TARIFF_COMPONENT_LABELS, type IncludedBenefits } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';
  import { api } from '#lib/api/index.js';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import IncludedBenefitsEditor from '#lib/components/IncludedBenefitsEditor.svelte';
  import { OfflineQueuedError } from '#lib/offline/index.js';
  import { setBreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { findComponent } from '#lib/utils/family.js';
  import { stickyActionsClass } from '#lib/utils/variant-classes.js';

  const family = getFamily();
  const personId = $derived(page.params.id as string);
  const componentId = $derived(page.params.componentId as string);
  const componentHref = $derived(
    resolve('/family/persons/[id]/components/[componentId]', { id: personId, componentId }),
  );
  const context = $derived(findComponent(family.members, personId, componentId));

  $effect(() => {
    if (!context) return;
    const { person, component } = context;
    setBreadcrumbEntity(personId, person.name, TARIFF_COMPONENT_LABELS[component.kind]);
  });

  let editor = $state<ReturnType<typeof IncludedBenefitsEditor> | null>(null);
  let benefits: IncludedBenefits | null = null;
  let valid = true;
  let saving = $state(false);
  let error = $state<string | null>(null);

  async function save() {
    error = null;
    if (!valid) {
      error = 'Bitte die markierten Felder prüfen.';
      editor?.focusFirstInvalid();
      return;
    }
    saving = true;
    try {
      await api.tariffComponents.update(componentId, { included_benefits: benefits });
      await family.load();
      toast.success('Leistungen gespeichert.');
    } catch (e) {
      saving = false;
      if (!(e instanceof OfflineQueuedError)) {
        error = e instanceof Error ? e.message : 'Die Leistungen konnten nicht gespeichert werden.';
        return;
      }
      // Stored for later — a second click would queue it twice.
      toast(e.message);
    }
    await goto(componentHref);
  }
</script>

<svelte:head><title>Leistungen · selbstbehalt</title></svelte:head>

<div class="space-y-6">
  <div class="space-y-1">
    <h1 class="text-2xl font-bold tracking-tight">Leistungen</h1>
    {#if context}
      <p class="text-muted-foreground">
        {TARIFF_COMPONENT_LABELS[context.component.kind]} · {context.person.name}
      </p>
    {/if}
  </div>

  {#if !context}
    <ErrorState message="Diesen Baustein gibt es nicht mehr." onRetry={() => family.load()} />
  {:else}
    <form
      class="space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <IncludedBenefitsEditor
        bind:this={editor}
        value={context.component.included_benefits ?? null}
        onchange={(value, isValid) => {
          benefits = value;
          valid = isValid;
        }}
      />
      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}
      <div class={cn('flex gap-2', stickyActionsClass)}>
        <Button variant="outline" class="h-12 px-5 text-base sm:h-11" href={componentHref}>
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
    </form>
  {/if}
</div>

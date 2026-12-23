<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Baustein hinzufügen" and „Baustein ändern" (docs/architecture.md §5.2). A new one also
  gets its first premium here; later premiums and the benefits have places of their own.

  Rendered only while open; the parent unmounts it through `onClose`.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import {
    TARIFF_COMPONENT_LABELS,
    paysInvoices,
    tariffComponentKindValues,
    type InsuredPerson,
    type TariffComponent,
    type TariffComponentKind,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { DialogContent, DialogHeader, DialogRoot, DialogTitle } from '@selbstbehalt/ui/dialog';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import { api } from '#lib/api/index.js';
  import OptionSelect from '#lib/components/OptionSelect.svelte';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { OfflineQueuedError } from '#lib/offline/index.js';

  let {
    person,
    component,
    onSaved,
    onQueued,
    onClose,
  }: {
    person: InsuredPerson;
    /** `null` for a new one. */
    component: TariffComponent | null;
    onSaved: (saved: TariffComponent) => void;
    /** The device is offline: the change is stored and sent later. */
    onQueued: (message: string) => void;
    onClose: () => void;
  } = $props();

  const initial = untrack(() => component);
  const insuredSince = untrack(() => person.start_date ?? '');

  let kind = $state<TariffComponentKind | ''>(initial?.kind ?? '');
  let tariffName = $state(initial?.tariff_name ?? '');
  let monthlyPremium = $state<number | null>(null);
  let selfRetention = $state<number | null>(initial?.self_retention || null);
  let startDate = $state(initial?.start_date ?? insuredSince);
  /** `null` until the user decides: then the kind suggests it. */
  let chosenRelevance = $state<boolean | null>(initial?.bre_relevant ?? null);
  const breRelevant = $derived(chosenRelevance ?? (kind !== '' && paysInvoices(kind)));

  let saving = $state(false);
  let error = $state<string | null>(null);

  const kinds = tariffComponentKindValues.map((value) => ({
    value,
    label: TARIFF_COMPONENT_LABELS[value],
  }));

  async function save() {
    error = null;
    if (kind === '') {
      error = 'Bitte die Art auswählen.';
      return;
    }
    if (!initial && monthlyPremium === null) {
      error = 'Bitte den Beitrag eingeben.';
      return;
    }
    const cover = {
      kind,
      tariff_name: tariffName.trim() || null,
      self_retention: selfRetention ?? 0,
      bre_relevant: breRelevant,
      // Stored only where it differs, so that it follows a corrected date of the person.
      start_date: startDate && startDate !== insuredSince ? startDate : null,
    };
    saving = true;
    try {
      const saved = initial
        ? await api.tariffComponents.update(initial.id, cover)
        : await api.tariffComponents.create(person.id, {
            ...cover,
            premiums: [
              {
                valid_from: startDate || person.components[0]!.premiums[0]!.valid_from,
                monthly_premium: monthlyPremium!,
              },
            ],
          });
      onClose();
      onSaved(saved);
    } catch (e) {
      if (e instanceof OfflineQueuedError) {
        // Already stored for later — a second click would queue it twice.
        onClose();
        onQueued(e.message);
        return;
      }
      error = e instanceof Error ? e.message : 'Der Baustein konnte nicht gespeichert werden.';
    } finally {
      saving = false;
    }
  }
</script>

<DialogRoot
  open
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <DialogContent class="max-h-[90dvh] overflow-y-auto">
    <DialogHeader>
      <DialogTitle>{initial ? 'Baustein ändern' : 'Baustein hinzufügen'}</DialogTitle>
    </DialogHeader>
    <form
      class="min-w-0 space-y-4"
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="space-y-1.5">
        <Label for="component-kind">Art</Label>
        <OptionSelect
          id="component-kind"
          items={kinds}
          value={kind}
          onValueChange={(value) => {
            if (value) kind = value as TariffComponentKind;
          }}
          placeholder="Bitte wählen …"
          triggerClass="w-full data-[size=default]:h-11"
        />
      </div>
      <div class="space-y-1.5">
        <Label for="component-tariff">Tarif</Label>
        <Input
          id="component-tariff"
          bind:value={tariffName}
          autocomplete="off"
          placeholder="wie im Versicherungsschein"
          class="h-11"
        />
      </div>
      {#if !initial}
        <div class="space-y-1.5">
          <Label for="component-premium">Beitrag im Monat (€)</Label>
          <Input
            id="component-premium"
            type="number"
            inputmode="decimal"
            min="0"
            step="0.01"
            required
            bind:value={monthlyPremium}
            class="h-11"
          />
        </div>
      {/if}
      <div class="space-y-1.5">
        <Label for="component-retention">Selbstbehalt im Jahr (€)</Label>
        <Input
          id="component-retention"
          type="number"
          inputmode="decimal"
          min="0"
          step="0.01"
          bind:value={selfRetention}
          placeholder="keiner"
          aria-describedby="component-retention-hint"
          class="h-11"
        />
        <p id="component-retention-hint" class="text-sm text-muted-foreground">
          Gilt nur für diesen Baustein.
        </p>
      </div>
      <div class="space-y-1.5">
        <Label for="component-start">Versichert seit</Label>
        <Input id="component-start" type="date" bind:value={startDate} class="h-11" />
      </div>
      <div class="flex items-start gap-3">
        <Checkbox
          id="component-bre"
          class="mt-0.5 size-5"
          checked={breRelevant}
          onCheckedChange={(checked) => (chosenRelevance = checked)}
          aria-labelledby="component-bre-label"
          aria-describedby="component-bre-hint"
        />
        <div class="space-y-1">
          <Label id="component-bre-label" for="component-bre" class="leading-snug">
            Zählt für die Beitragsrückerstattung
          </Label>
          <p id="component-bre-hint" class="text-sm text-muted-foreground">
            Nach seinem Beitrag richtet sich die Höhe, und eine Auszahlung beendet die
            leistungsfreie Zeit.
          </p>
        </div>
      </div>
      {#if error}
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      {/if}
      <Button type="submit" class="h-11 w-full" disabled={saving}>
        {initial ? 'Speichern' : 'Hinzufügen'}
      </Button>
    </form>
  </DialogContent>
</DialogRoot>

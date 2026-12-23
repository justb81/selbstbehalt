<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Takes a person into a contract (§5.5 `insured_persons`): who it is, since when, and the
  first Tarifbaustein. Everything else is entered on the page of the person (§5.2).
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { api, ApiError } from '#lib/api/index.js';
  import {
    TARIFF_COMPONENT_LABELS,
    paysInvoices,
    personLabel,
    tariffComponentKindValues,
    type Contract,
    type InsuredPerson,
    type Person,
    type TariffComponentKind,
  } from '@selbstbehalt/shared';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { Card, CardContent, CardHeader, CardTitle } from '@selbstbehalt/ui/card';
  import { Input } from '@selbstbehalt/ui/input';
  import { Label } from '@selbstbehalt/ui/label';
  import OptionSelect from '#lib/components/OptionSelect.svelte';

  type Props = {
    contract: Contract;
    /** The persons selectable as the insured one. */
    persons: Person[];
    onsaved: (insured: InsuredPerson) => void;
    oncancel: () => void;
  };

  let { contract, persons, onsaved, oncancel }: Props = $props();

  let personId = $state('');
  let kvnr = $state('');
  // Usually the same day, and without one no reimbursement can be calculated (§8.4).
  // svelte-ignore state_referenced_locally
  let startDate = $state(contract.start_date);

  let componentKind = $state<TariffComponentKind>('kranken');
  let tariffName = $state('');
  let monthlyPremium = $state<number | null>(null);
  let selfRetention = $state<number | null>(null);

  let saving = $state(false);
  let saveError = $state<string | null>(null);
  let personTrigger = $state<HTMLElement | null>(null);

  // The form opens at the very end of the page — move focus into it so keyboard
  // and screen-reader users are not left behind at the "hinzufügen" button.
  onMount(() => {
    void tick().then(() => personTrigger?.focus());
  });

  const componentKinds = tariffComponentKindValues.map((value) => ({
    value,
    label: TARIFF_COMPONENT_LABELS[value],
  }));

  const personOptions = $derived(persons.map((p) => ({ value: p.id, label: personLabel(p) })));

  async function save() {
    if (!personId) {
      saveError = 'Bitte eine Person auswählen.';
      personTrigger?.focus();
      return;
    }
    if (monthlyPremium === null) {
      saveError = 'Bitte den Beitrag im Monat eingeben.';
      return;
    }

    saving = true;
    saveError = null;
    try {
      const saved = await api.insured.create(contract.id, {
        person_id: personId,
        kvnr: kvnr.trim() || null,
        start_date: startDate || null,
        components: [
          {
            kind: componentKind,
            tariff_name: tariffName.trim() || null,
            self_retention: selfRetention ?? 0,
            bre_relevant: paysInvoices(componentKind),
            premiums: [
              { valid_from: startDate || contract.start_date, monthly_premium: monthlyPremium },
            ],
          },
        ],
      });
      onsaved(saved);
    } catch (e) {
      saveError =
        e instanceof ApiError || e instanceof Error ? e.message : 'Speichern fehlgeschlagen.';
    } finally {
      saving = false;
    }
  }
</script>

<Card class="border-primary border-2">
  <CardHeader>
    <CardTitle class="text-base">Person aufnehmen</CardTitle>
  </CardHeader>
  <CardContent>
    <form
      class="space-y-4"
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div class="space-y-1">
          <Label for="ip-person">Person <span class="text-destructive">*</span></Label>
          <OptionSelect
            id="ip-person"
            value={personId}
            onValueChange={(v) => {
              if (v) personId = v;
            }}
            items={personOptions}
            placeholder="Bitte wählen …"
            bind:ref={personTrigger}
          />
        </div>

        <div class="space-y-1">
          <Label for="ip-kvnr">KVNR</Label>
          <!-- A KVNR is one capital letter + 9 digits: suggest capitals, never autocorrect. -->
          <Input
            id="ip-kvnr"
            type="text"
            bind:value={kvnr}
            placeholder="optional"
            autocapitalize="characters"
            autocorrect="off"
            spellcheck="false"
          />
        </div>

        <div class="space-y-1">
          <Label for="ip-start">Versichert seit</Label>
          <Input id="ip-start" type="date" bind:value={startDate} />
        </div>
      </div>

      <fieldset class="space-y-3 rounded-md border border-border bg-muted/30 p-3">
        <legend class="px-1 text-sm font-medium">Erster Baustein</legend>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <Label for="ip-component">Art</Label>
            <OptionSelect
              id="ip-component"
              value={componentKind}
              onValueChange={(v) => {
                if (v) componentKind = v as TariffComponentKind;
              }}
              items={componentKinds}
            />
          </div>

          <div class="space-y-1">
            <Label for="ip-tariff">Tarif</Label>
            <Input id="ip-tariff" type="text" bind:value={tariffName} placeholder="optional" />
          </div>

          <div class="space-y-1">
            <Label for="ip-premium">
              Beitrag im Monat (€) <span class="text-destructive">*</span>
            </Label>
            <Input
              id="ip-premium"
              type="number"
              inputmode="decimal"
              bind:value={monthlyPremium}
              min="0"
              step="0.01"
              required
            />
          </div>

          <div class="space-y-1">
            <Label for="ip-self-retention">Selbstbehalt im Jahr (€)</Label>
            <Input
              id="ip-self-retention"
              type="number"
              inputmode="decimal"
              bind:value={selfRetention}
              min="0"
              step="0.01"
              placeholder="keiner"
            />
          </div>
        </div>
      </fieldset>

      {#if saveError}
        <Alert variant="destructive">
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      {/if}

      <div class="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? 'Wird gespeichert …' : 'Aufnehmen'}
        </Button>
        <Button type="button" variant="outline" onclick={oncancel}>Abbrechen</Button>
      </div>
    </form>
  </CardContent>
</Card>

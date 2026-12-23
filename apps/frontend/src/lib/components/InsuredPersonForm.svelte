<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Create/edit form for one `insured_persons` row (§5.5): the person it belongs to, how long
  she is insured and the BRE-Staffel. A new one also needs her first Tarifbaustein; from then
  on the components are maintained on their own pages (§5.2).

  All fields are labelled (`Label for` + `id`), the BRE ladder is a `RepeaterTable` and the
  first field takes focus on mount.

  Props are read once, at construction — mount the form under a `{#key}` to edit
  a different insured person.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { api, ApiError } from '#lib/api/index.js';
  import {
    BRE_UNIT_LABELS,
    TARIFF_COMPONENT_LABELS,
    paysInvoices,
    personLabel,
    tariffComponentKindValues,
    type BRELevel,
    type BREStructure,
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
  import { Textarea } from '@selbstbehalt/ui/textarea';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import RepeaterTable, { type RepeaterColumn } from './RepeaterTable.svelte';

  type Props = {
    contract: Contract;
    /** The row being edited, or `null` for a new insured person. */
    insured: InsuredPerson | null;
    /** The persons selectable as the insured one. */
    persons: Person[];
    onsaved: (insured: InsuredPerson) => void;
    oncancel: () => void;
  };

  let { contract, insured, persons, onsaved, oncancel }: Props = $props();

  /** One BRE ladder step as typed into the form (§8.3: percent-of-premium or fixed EUR). */
  type BreLevelForm = {
    claim_free_years: number | undefined;
    unit: 'pct' | 'eur';
    bre_years: number | undefined;
    pct_of_premium: number | undefined;
    fixed_amount_eur: number | undefined;
  };

  function defaultBreLevel(claimFreeYears = 1): BreLevelForm {
    return {
      claim_free_years: claimFreeYears,
      unit: 'pct',
      bre_years: 1,
      pct_of_premium: 100,
      fixed_amount_eur: 0,
    };
  }

  // Read once on purpose — the form owns its fields once it is mounted.
  // svelte-ignore state_referenced_locally
  const initial = insured;

  let personId = $state(initial?.person_id ?? '');
  let kvnr = $state(initial?.kvnr ?? '');
  let startDate = $state(initial?.start_date ?? '');
  let endDate = $state(initial?.end_date ?? '');
  let notes = $state(initial?.notes ?? '');

  // The first Tarifbaustein, only asked for with a new insured person.
  let componentKind = $state<TariffComponentKind>('kranken');
  let tariffName = $state('');
  let monthlyPremium = $state<number | null>(null);
  let selfRetention = $state<number | null>(null);

  let hasBre = $state(initial?.bre_structure != null);
  let streakStart = $state(initial?.bre_structure?.current_streak_start ?? '');
  let breLevels = $state<BreLevelForm[]>(
    initial?.bre_structure
      ? initial.bre_structure.levels.map((l) => ({
          claim_free_years: l.claim_free_years,
          unit: l.fixed_amount_eur !== undefined ? ('eur' as const) : ('pct' as const),
          bre_years: l.bre_years ?? 1,
          pct_of_premium: l.pct_of_premium ?? 100,
          fixed_amount_eur: l.fixed_amount_eur ?? 0,
        }))
      : [defaultBreLevel()],
  );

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

  const BRE_COLUMNS: RepeaterColumn[] = [
    { key: 'years', label: 'Leistungsfreie Jahre' },
    { key: 'unit', label: 'Art' },
    { key: 'refund', label: 'Rückerstattung' },
  ];

  const BRE_UNIT_ITEMS = (['pct', 'eur'] as const).map((unit) => ({
    value: unit,
    label: BRE_UNIT_LABELS[unit],
  }));

  function addBreLevel() {
    const last = breLevels[breLevels.length - 1]?.claim_free_years ?? 0;
    breLevels.push(defaultBreLevel(last + 1));
  }

  function buildBreStructure(): BREStructure | null {
    if (!hasBre) return null;
    return {
      type: 'staffel',
      levels: breLevels.map((l): BRELevel =>
        l.unit === 'eur'
          ? {
              claim_free_years: l.claim_free_years ?? 0,
              fixed_amount_eur: l.fixed_amount_eur ?? 0,
            }
          : {
              claim_free_years: l.claim_free_years ?? 0,
              bre_years: l.bre_years ?? 0,
              pct_of_premium: l.pct_of_premium ?? 0,
            },
      ),
      current_streak_start: streakStart || null,
    };
  }

  async function save() {
    if (!personId) {
      saveError = 'Bitte eine Person auswählen.';
      personTrigger?.focus();
      return;
    }
    if (!insured && monthlyPremium === null) {
      saveError = 'Bitte den Beitrag im Monat eingeben.';
      return;
    }

    const body = {
      person_id: personId,
      kvnr: kvnr.trim() || null,
      bre_structure: buildBreStructure(),
      start_date: startDate.trim() || null,
      end_date: endDate.trim() || null,
      notes: notes.trim() || null,
    };

    saving = true;
    saveError = null;
    try {
      const saved = insured
        ? await api.insured.update(insured.id, body)
        : await api.insured.create(contract.id, {
            ...body,
            components: [
              {
                kind: componentKind,
                tariff_name: tariffName.trim() || null,
                self_retention: selfRetention ?? 0,
                bre_relevant: paysInvoices(componentKind),
                premiums: [
                  {
                    valid_from: startDate || contract.start_date,
                    monthly_premium: monthlyPremium!,
                  },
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
    <CardTitle class="text-base">
      {insured ? 'Versicherte Person bearbeiten' : 'Neue versicherte Person'}
    </CardTitle>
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

        <div class="space-y-1">
          <Label for="ip-end">Versichert bis</Label>
          <Input id="ip-end" type="date" bind:value={endDate} />
        </div>
      </div>

      {#if !insured}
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
      {/if}

      <div class="space-y-1">
        <Label for="ip-notes">Notizen</Label>
        <Textarea id="ip-notes" bind:value={notes} rows={2} />
      </div>

      <!-- BRE-Staffel (§8.3) -->
      <div class="space-y-3 rounded-md border border-border bg-muted/30 p-3">
        <div class="flex items-center gap-2">
          <Checkbox
            id="ip-has-bre"
            bind:checked={hasBre}
            aria-labelledby="ip-has-bre-label"
            aria-controls="ip-bre"
          />
          <Label id="ip-has-bre-label" for="ip-has-bre" class="cursor-pointer font-normal">
            BRE-Staffel konfigurieren
          </Label>
        </div>

        {#if hasBre}
          <div id="ip-bre" class="space-y-3">
            <div class="space-y-1">
              <Label for="ip-streak-start">Leistungsfreiheit begann am</Label>
              <Input id="ip-streak-start" type="date" bind:value={streakStart} class="max-w-xs" />
            </div>

            <RepeaterTable
              caption="Stufen der Beitragsrückerstattung"
              columns={BRE_COLUMNS}
              rows={breLevels}
              idPrefix="ip-bre"
              addLabel="Stufe hinzufügen"
              removeLabel={() => 'Stufe entfernen'}
              canRemove={() => breLevels.length > 1}
              onAdd={addBreLevel}
              onRemove={(i) => breLevels.splice(i, 1)}
              onRestore={(i, row) => breLevels.splice(i, 0, row)}
            >
              {#snippet cell({ row, index: i, column, headerId })}
                {#if column.key === 'years'}
                  <Input
                    type="number"
                    bind:value={row.claim_free_years}
                    min="1"
                    step="1"
                    required
                    aria-labelledby={headerId}
                  />
                {:else if column.key === 'unit'}
                  <OptionSelect
                    aria-labelledby={headerId}
                    value={row.unit}
                    onValueChange={(v) => {
                      if (v) row.unit = v as BreLevelForm['unit'];
                    }}
                    items={BRE_UNIT_ITEMS}
                  />
                {:else if row.unit === 'pct'}
                  <span class="flex min-w-0 items-center gap-1">
                    <Input
                      type="number"
                      bind:value={row.bre_years}
                      min="0"
                      step="0.5"
                      required
                      class="w-20 flex-shrink-0"
                      aria-label="Stufe {i + 1}: Anzahl Monatsbeiträge"
                    />
                    <span class="text-xs whitespace-nowrap text-muted-foreground">×</span>
                    <Input
                      type="number"
                      bind:value={row.pct_of_premium}
                      min="0"
                      max="100"
                      step="1"
                      required
                      class="w-20 flex-shrink-0"
                      aria-label="Stufe {i + 1}: Anteil am Monatsbeitrag (%)"
                    />
                    <span class="text-xs whitespace-nowrap text-muted-foreground">%</span>
                  </span>
                {:else}
                  <span class="flex min-w-0 items-center gap-1">
                    <Input
                      type="number"
                      bind:value={row.fixed_amount_eur}
                      min="0"
                      step="0.01"
                      required
                      class="w-28 flex-shrink-0"
                      aria-label="Stufe {i + 1}: Fixer Rückerstattungsbetrag (€)"
                    />
                    <span class="text-xs whitespace-nowrap text-muted-foreground">€</span>
                  </span>
                {/if}
              {/snippet}
            </RepeaterTable>
          </div>
        {/if}
      </div>

      {#if saveError}
        <Alert variant="destructive">
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      {/if}

      <div class="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? 'Wird gespeichert …' : insured ? 'Speichern' : 'Hinzufügen'}
        </Button>
        <Button type="button" variant="outline" onclick={oncancel}>Abbrechen</Button>
      </div>
    </form>
  </CardContent>
</Card>

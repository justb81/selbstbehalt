<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Below the name of the practice (docs/architecture.md §5.2): says whether the app knows
  it, offers known ones while the user types, and asks what a changed name means when other
  invoices carry it too.
-->
<script lang="ts">
  import type { Provider } from '@selbstbehalt/shared';
  import { Button } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';
  import { completeProvider, noteOnProvider } from '#lib/utils/provider-recognition.js';

  let {
    providers,
    name,
    current = null,
    editing = true,
    rename = $bindable(null),
    disabled = false,
    onPick,
  }: {
    providers: Provider[];
    name: string;
    /** The practice the stored invoice belongs to. */
    current?: Provider | null;
    /** The name is in a field right now, so known practices can be offered. */
    editing?: boolean;
    /** Whether all invoices of `current` get the new name; `null` until the user says so. */
    rename?: boolean | null;
    disabled?: boolean;
    onPick: (provider: Provider) => void;
  } = $props();

  const note = $derived(noteOnProvider(providers, name, current));
  const offered = $derived(
    editing && note && note.kind !== 'known'
      ? completeProvider(providers, name).filter((provider) => provider.id !== current?.id)
      : [],
  );
  const renames = $derived(note?.kind === 'rename' && (rename ?? note.likely));

  const text = $derived.by(() => {
    switch (note?.kind) {
      case 'known':
        return note.provider.name === name.trim()
          ? 'Bekannte Praxis'
          : `Bekannt als „${note.provider.name}“`;
      case 'new':
        return offered.length > 0
          ? 'Sonst wird eine neue Praxis angelegt.'
          : 'Neue Praxis. Beim nächsten Mal ist sie bekannt.';
      case 'rename':
        if (note.others === 0 || renames) {
          return `Die Praxis „${note.provider.name}“ wird umbenannt.`;
        }
        return `„${name.trim()}“ wird als neue Praxis angelegt.`;
      default:
        return null;
    }
  });
</script>

{#snippet choice(value: boolean, label: string)}
  <Button
    variant="outline"
    class={cn(
      'h-auto min-h-11 flex-1 whitespace-normal',
      renames === value && 'border-primary bg-primary/10 font-semibold',
    )}
    aria-pressed={renames === value}
    {disabled}
    onclick={() => (rename = value)}
  >
    {label}
  </Button>
{/snippet}

<div class="space-y-2 text-sm">
  {#if offered.length > 0}
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Bekannte Praxen">
      <span class="text-muted-foreground" aria-hidden="true">Meinst du</span>
      {#each offered as provider (provider.id)}
        <Button
          variant="outline"
          class="h-auto min-h-11 rounded-full px-4 whitespace-normal"
          {disabled}
          onclick={() => onPick(provider)}
        >
          {provider.name}
        </Button>
      {/each}
    </div>
  {/if}
  {#if note?.kind === 'rename' && note.others > 0}
    <p id="provider-rename">
      „{note.provider.name}“ steht noch auf {note.others === 1
        ? 'einer anderen Rechnung'
        : `${note.others} anderen Rechnungen`}.
    </p>
    <div class="flex flex-wrap gap-2" role="group" aria-labelledby="provider-rename">
      {@render choice(true, 'Überall ändern')}
      {@render choice(false, 'Nur hier')}
    </div>
  {/if}
  <p role="status" class="text-muted-foreground empty:hidden">{text ?? ''}</p>
</div>

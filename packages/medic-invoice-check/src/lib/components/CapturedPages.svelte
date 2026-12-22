<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The pages captured so far (docs/architecture.md §6.1): shown when one of them is hard to
  read, and on request while pages are still being added. A bad page is replaced on its
  own, the others stay. The verdict is advice, never a wall: „So lassen" always goes on.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import CheckIcon from '@lucide/svelte/icons/check';
  import FileTextIcon from '@lucide/svelte/icons/file-text';
  import Trash2Icon from '@lucide/svelte/icons/trash-2';
  import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';
  import { isDoubtful, type CapturedPage } from '../ocr/captured-pages';
  import PageThumbnail from './PageThumbnail.svelte';

  let {
    pages,
    onReplace,
    onRemove,
    onAdd,
    onKeep,
    onDone,
  }: {
    pages: CapturedPage[];
    onReplace: (page: CapturedPage) => void;
    onRemove: (page: CapturedPage) => void;
    onAdd: () => void;
    /** The user wants the doubtful pages read as they are. */
    onKeep: () => void;
    onDone: () => void;
  } = $props();

  /** One question at a time: the first doubtful page. */
  const doubtfulIndex = $derived(pages.findIndex(isDoubtful));
  const doubtful = $derived(pages[doubtfulIndex] ?? null);
  const replaceLabel = $derived.by(() => {
    if (pages.length === 1) return doubtful?.source === 'camera' ? 'Neu aufnehmen' : 'Ersetzen';
    const verb = doubtful?.source === 'camera' ? 'neu aufnehmen' : 'ersetzen';
    return `Seite ${doubtfulIndex + 1} ${verb}`;
  });
  const name = (index: number) => (pages.length > 1 ? `Seite ${index + 1}` : 'Die Aufnahme');

  let heading = $state<HTMLElement | null>(null);
  onMount(() => heading?.focus());
</script>

<div class="flex flex-col gap-6">
  <div class="space-y-1.5">
    <h2 bind:this={heading} tabindex="-1" class="text-xl font-bold tracking-tight outline-none">
      {#if doubtful}
        {name(doubtfulIndex)} {doubtful.issues[0]!.finding}
      {:else}
        {pages.length === 1 ? '1 Seite' : `${pages.length} Seiten`} aufgenommen
      {/if}
    </h2>
    {#if doubtful}
      <p class="text-muted-foreground">
        {doubtful.issues.map((issue) => issue.hint).join(' ')}
        {#if pages.length > 1}Die anderen Seiten bleiben erhalten.{/if}
      </p>
    {/if}
  </div>

  <ul class="grid grid-cols-2 items-end gap-4 sm:grid-cols-3 lg:grid-cols-4">
    {#each pages as page, i (page.id)}
      {@const bad = isDoubtful(page)}
      <li class="space-y-2">
        <div
          class={cn(
            'flex justify-center overflow-hidden rounded-md border',
            bad && 'border-warning ring-2 ring-warning',
          )}
        >
          {#if page.preview}
            <PageThumbnail image={page.preview.image} class="w-full" />
          {:else}
            <FileTextIcon class="text-muted-foreground my-12 size-10" />
          {/if}
        </div>
        <div class="flex min-h-11 items-center gap-1.5 text-sm font-medium">
          {#if bad}
            <TriangleAlertIcon class="text-warning size-4 shrink-0" />
          {:else}
            <CheckIcon class="text-success size-4 shrink-0" />
          {/if}
          <span class="flex-1">Seite {i + 1}{bad ? ` ${page.issues[0]!.finding}` : ''}</span>
          <Button
            variant="ghost"
            size="icon"
            class="text-muted-foreground size-11"
            aria-label="Seite {i + 1} löschen"
            onclick={() => onRemove(page)}
          >
            <Trash2Icon class="size-4" />
          </Button>
        </div>
      </li>
    {/each}
  </ul>

  <div class="flex flex-wrap gap-2">
    {#if doubtful}
      <Button variant="outline" class="h-11 px-4 text-base" onclick={onKeep}>So lassen</Button>
      <Button class="h-11 flex-1 px-4 text-base sm:flex-none" onclick={() => onReplace(doubtful)}>
        {replaceLabel}
      </Button>
    {:else}
      <Button variant="outline" class="h-11 px-4 text-base" onclick={onAdd}>Weitere Seite</Button>
      <Button class="h-11 flex-1 px-4 text-base sm:flex-none" onclick={onDone}>Fertig</Button>
    {/if}
  </div>
</div>

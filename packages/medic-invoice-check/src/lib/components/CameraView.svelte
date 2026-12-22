<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  The in-app camera (docs/architecture.md §6.1): covers the whole screen, bottom
  navigation included, so that the shutter is the only round button in sight. While the
  user frames the page, the preview is judged a few times a second and the most helpful
  advice is shown (issue #281). The shutter adds a page and keeps the camera open.

  The stream lives exactly as long as this component: it is released on destroy, also when
  the permission arrives only after the user has left (privacy, §8.1).
-->
<script lang="ts" module>
  /** What the camera needs from the outside; injectable for tests. */
  export interface CameraDeps {
    requestCameraStream: () => Promise<MediaStream>;
    stopStream: (stream: MediaStream) => void;
    capturePhoto: (stream: MediaStream, video: HTMLVideoElement) => Promise<ImageData>;
    /** Judges one frame's capture quality (issues #279/#281). */
    assessQuality: (image: ImageData) => QualityReport;
    /** Grabs a small preview frame for the live advice (issue #281). */
    grabPreviewFrame: (video: HTMLVideoElement) => Promise<ImageData | null>;
  }

  /**
   * Pause between two samples of the preview, in milliseconds. At ~2.5 samples a second
   * the advice keeps up with the user moving the page while the preview stays smooth.
   */
  const LIVE_SAMPLE_INTERVAL_MS = 400;
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import FileIcon from '@lucide/svelte/icons/file';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '@selbstbehalt/ui/button';
  import { cn } from '@selbstbehalt/ui/utils';
  import { QUALITY_OK_HINT, type QualityReport } from '../ocr/quality';
  import PageThumbnail from './PageThumbnail.svelte';

  let {
    deps,
    pageCount,
    lastImage,
    retakeNumber,
    leaveHref,
    onPhoto,
    onDone,
    onShowPages,
    onPickFiles,
    onSkip,
    onClose,
    onFailed,
  }: {
    deps: CameraDeps;
    /** Pages captured so far. */
    pageCount: number;
    /** Picture of the latest of them. */
    lastImage: ImageData | null;
    /** Number of the page this photo replaces, or `null` while adding pages. */
    retakeNumber: number | null;
    /** Closing leaves the screen for this address instead of calling {@link onClose}. */
    leaveHref: string | undefined;
    onPhoto: (image: ImageData) => void;
    onDone: () => void;
    onShowPages: () => void;
    onPickFiles: () => void;
    /** On to the form without a photo; left out where the user came from there. */
    onSkip: (() => void) | undefined;
    onClose: () => void;
    onFailed: (error: unknown) => void;
  } = $props();

  let video = $state<HTMLVideoElement | null>(null);
  let stream = $state.raw<MediaStream | null>(null);
  /** A photo is on its way; going on now would lose it. */
  let shooting = $state(false);
  let quality = $state.raw<QualityReport | null>(null);
  let gone = false;

  const pagesLabel = $derived(pageCount === 1 ? '1 Seite' : `${pageCount} Seiten`);
  const shutterLabel = $derived.by(() => {
    if (retakeNumber !== null) return `Seite ${retakeNumber} neu aufnehmen`;
    return pageCount > 0 ? 'Weitere Seite aufnehmen' : 'Seite aufnehmen';
  });
  /** One line only: what to change, or that it is time to press the shutter. */
  const hint = $derived.by(() => {
    if (!stream) return 'Kamera wird gestartet …';
    if (!quality) return null;
    if (quality.issues[0]) return quality.issues[0].liveHint;
    return pageCount > 0 && retakeNumber === null
      ? 'Noch eine Seite? Weiter auslösen'
      : QUALITY_OK_HINT;
  });

  onMount(async () => {
    try {
      const opened = await deps.requestCameraStream();
      if (gone) {
        deps.stopStream(opened);
        return;
      }
      stream = opened;
    } catch (err) {
      if (!gone) onFailed(err);
      return;
    }
    if (!video) return;
    video.srcObject = stream;
    // `play()` returns a promise per spec, but not in every environment (jsdom).
    void video.play()?.catch(() => undefined);
    void samplePreview();
  });

  onDestroy(() => {
    gone = true;
    if (stream) deps.stopStream(stream);
    if (video) video.srcObject = null;
  });

  async function samplePreview(): Promise<void> {
    while (!gone && video) {
      try {
        const frame = await deps.grabPreviewFrame(video);
        if (frame && !gone) quality = deps.assessQuality(frame);
      } catch {
        // A dropped sample is not worth surfacing: the next one follows shortly.
      }
      await new Promise((resolve) => setTimeout(resolve, LIVE_SAMPLE_INTERVAL_MS));
    }
  }

  async function shoot(): Promise<void> {
    if (!video || !stream || shooting) return;
    shooting = true;
    try {
      const image = await deps.capturePhoto(stream, video);
      if (!gone) onPhoto(image);
    } catch (err) {
      if (!gone) onFailed(err);
    } finally {
      shooting = false;
    }
  }

  const ON_BLACK = 'text-white hover:bg-white/10 hover:text-white';
</script>

{#snippet closeIcon()}
  <XIcon class="size-6" />
  <span class="sr-only">Schließen</span>
{/snippet}

<div class="fixed inset-0 z-[60] flex flex-col bg-black text-white">
  <div class="flex min-h-14 items-center gap-2 px-2">
    {#if leaveHref}
      <Button href={leaveHref} variant="ghost" size="icon" class={cn('size-11', ON_BLACK)}>
        {@render closeIcon()}
      </Button>
    {:else}
      <Button variant="ghost" size="icon" class={cn('size-11', ON_BLACK)} onclick={onClose}>
        {@render closeIcon()}
      </Button>
    {/if}
    {#if retakeNumber !== null}
      <p class="text-base font-semibold">Seite {retakeNumber} neu aufnehmen</p>
    {/if}
  </div>

  <div class="relative min-h-0 flex-1">
    <video
      bind:this={video}
      playsinline
      muted
      aria-label="Kameravorschau"
      class={cn('size-full object-cover', shooting && 'opacity-40')}
    ></video>
    <div
      role="status"
      class="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4"
    >
      {#if hint}
        <span
          class={cn(
            'rounded-full px-4 py-2 text-base font-semibold',
            quality?.ok ? 'bg-emerald-700' : 'bg-black/80',
          )}
        >
          {hint}
        </span>
      {/if}
    </div>
  </div>

  <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pt-6 pb-8">
    <div class="flex justify-center">
      {#if retakeNumber === null && pageCount > 0}
        <Button
          variant="ghost"
          class={cn('h-auto flex-col gap-1.5 py-1', ON_BLACK)}
          aria-label="{pagesLabel} ansehen"
          disabled={shooting}
          onclick={onShowPages}
        >
          {#if lastImage}
            <PageThumbnail image={lastImage} class="h-12 w-auto rounded-sm" />
          {/if}
          <span>{pagesLabel}</span>
        </Button>
      {:else if retakeNumber === null}
        <Button variant="ghost" class={cn('h-16 flex-col gap-1.5', ON_BLACK)} onclick={onPickFiles}>
          <FileIcon class="size-6" />
          PDF oder Bild
        </Button>
      {/if}
    </div>
    <Button
      variant="ghost"
      disabled={!stream || shooting}
      onclick={shoot}
      aria-label={shutterLabel}
      class="size-20 rounded-full border-4 border-white p-0 hover:bg-white/20"
    >
      <span class="size-15 rounded-full bg-white"></span>
    </Button>
    <div class="flex justify-center">
      {#if retakeNumber === null && pageCount > 0}
        <Button class="h-11 px-5 text-base" disabled={shooting} onclick={onDone}>Fertig</Button>
      {:else if retakeNumber === null && onSkip}
        <Button variant="ghost" class={cn('h-16 flex-col gap-1.5', ON_BLACK)} onclick={onSkip}>
          <PencilIcon class="size-6" />
          Von Hand
        </Button>
      {/if}
    </div>
  </div>
  <p class="sr-only" role="status">{pageCount > 0 ? `${pagesLabel} aufgenommen` : ''}</p>
</div>

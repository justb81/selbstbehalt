<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  OCRScanner (docs/architecture.md §6.1/§5.2, issue #26): from a paper invoice, photos or
  a PDF to a parsed `ScanResult`. It captures the pages, has the user settle the ones that
  are hard to read, recognises them on the device and parses them against a fee schedule
  guessed from the text (issues #183/#224). A wrong guess is corrected afterwards via the
  per-position Kategorie in `InvoiceReview`, like any other misread field.

  Which camera takes the photo is decided by `cameraPlan` (issue #380): the in-app one,
  which can open by itself, or the phone's own camera app.

  Capture quality is judged before the expensive step, not after it (issue #279). The
  verdict never blocks (ADR-0012), and only the page in question is taken again.

  Privacy by design: frames are recognised on-device and only the parsed text/metadata
  leaves this component, together with a downscaled copy of each page for the review
  screen, which the parent drops when the invoice is saved or abandoned. Nothing is
  uploaded or persisted here (docs/architecture.md §2.2, §8.1).

  The capture/preprocess/recognise steps are injectable via `deps` so the flow is
  unit-testable without a real camera, worker or DOM.
-->
<script lang="ts" module>
  /** Why the user is back at the choice after a capture. */
  export interface ScanNotice {
    title: string;
    text: string;
    /** The page it is about, where there is a picture of it. */
    image: ImageData | null;
  }
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';

  import {
    cameraPlan as defaultCameraPlan,
    capturePhoto as defaultCapturePhoto,
    grabPreviewFrame as defaultGrabPreviewFrame,
    requestCameraStream as defaultRequestCameraStream,
    stopStream as defaultStopStream,
    sortFilesByName,
    type CameraPlan,
  } from '../ocr/capture';
  import {
    isDoubtful,
    placePages,
    type CapturedPage,
    type CaptureTarget,
    type PageSource,
  } from '../ocr/captured-pages';
  import { preprocess as defaultPreprocess, QUALITY_METRIC_MAX_SIDE } from '../ocr/preprocess';
  import { assessImageQuality as defaultAssessQuality } from '../ocr/quality';
  import { disposeScanOcr, loadAllInvoicePages, recognizeInvoiceImage } from '../ocr/scan-ocr';
  import { buildScanResult, type ScanResult } from '../ocr/scan-flow';
  import {
    buildScanPreview,
    createTextPagePreview,
    type PageLineRange,
    type PagePreview,
    type ScanPreview,
  } from '../ocr/preview';
  import { SUPPORTED_INVOICE_SCHEDULES, loadFeeTable } from '@selbstbehalt/fee-rules';
  import type { OcrProgress, OcrResult, ScanPage } from '../ocr/types';
  import CameraView, { type CameraDeps } from './CameraView.svelte';
  import CapturedPages from './CapturedPages.svelte';
  import PageThumbnail from './PageThumbnail.svelte';
  import { Button } from '@selbstbehalt/ui/button';
  import { Progress } from '@selbstbehalt/ui/progress';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import CameraIcon from '@lucide/svelte/icons/camera';
  import FileIcon from '@lucide/svelte/icons/file';
  import FileTextIcon from '@lucide/svelte/icons/file-text';
  import PencilIcon from '@lucide/svelte/icons/pencil';
  import ScanIcon from '@lucide/svelte/icons/scan';
  import { cn } from '@selbstbehalt/ui/utils';

  /** Injection points so the scanner can run without a camera/worker (tests). */
  interface ScannerDeps extends CameraDeps {
    /** Expands the whole selection into one page list (multi-sheet invoices). */
    filesToPages: (files: File[]) => Promise<ScanPage[]>;
    preprocess: (image: ImageData) => ImageData;
    recognize: (
      image: ImageData,
      onProgress?: (progress: OcrProgress) => void,
    ) => Promise<OcrResult[]>;
    cameraPlan: () => CameraPlan;
  }

  let {
    onScanned,
    onSkip,
    resuming = false,
    openCamera = false,
    leaveHref = undefined,
    autoFile = null,
    notice = null,
    deps = {},
  }: {
    /**
     * Called with the parsed result once the pages have been recognised, plus the
     * in-memory page previews the review screen draws the recognised lines on. The
     * preview holds pixels: it is never persisted or uploaded, and the caller must drop
     * it when the scan is saved or abandoned.
     */
    onScanned: (result: ScanResult, preview: ScanPreview) => void;
    /** On to the form without a (new) scan. */
    onSkip: () => void;
    /** The user comes from the form and may want to go back to it. */
    resuming?: boolean;
    /** Open the camera right away where the device is made for it ({@link CameraPlan}). */
    openCamera?: boolean;
    /** Where closing a camera that opened by itself leads; without it, to the choice. */
    leaveHref?: string;
    /** A file supplied by the caller (PWA share target, issue #158), scanned at once. */
    autoFile?: File | null;
    /** Shown above the choice, with the focus on it. */
    notice?: ScanNotice | null;
    deps?: Partial<ScannerDeps>;
  } = $props();

  // `deps` is injected once (tests) and never changes; capturing the initial
  // value here is intentional, so silence the seed-once reactivity warning.
  // svelte-ignore state_referenced_locally
  const steps: ScannerDeps = {
    filesToPages: (files) => loadAllInvoicePages(files),
    preprocess: (image) => defaultPreprocess(image, { contrast: 1.2 }),
    recognize: recognizeInvoiceImage,
    cameraPlan: defaultCameraPlan,
    requestCameraStream: () => defaultRequestCameraStream(),
    stopStream: defaultStopStream,
    capturePhoto: (stream, video) => defaultCapturePhoto(stream, video),
    assessQuality: (image) => defaultAssessQuality(image),
    grabPreviewFrame: (video) => defaultGrabPreviewFrame(video, QUALITY_METRIC_MAX_SIDE),
    ...deps,
  };
  const plan = steps.cameraPlan();

  type Phase = 'start' | 'camera' | 'pages' | 'reading';
  let phase = $state<Phase>('start');
  let error = $state<string | null>(null);

  /**
   * Full-resolution frames of the current invoice. Raw, because they must not be wrapped
   * in proxies, and dropped as soon as they are read or the view is left.
   */
  let pages = $state.raw<CapturedPage[]>([]);
  let target = $state<CaptureTarget>('new');
  /** No more pages to come: once none is doubtful, recognition starts by itself. */
  let complete = false;

  let openedByItself = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);
  let photoInput = $state<HTMLInputElement | null>(null);

  let progress = $state<OcrProgress | null>(null);
  let readIndex = $state(0);
  /** Name of a single chosen file, shown while it is read. */
  let documentName = $state<string | null>(null);
  /** Identifies the run in flight; a newer one or a cancel makes it stale. */
  let run = 0;

  const retakeNumber = $derived(
    typeof target === 'number' ? pages.findIndex((page) => page.id === target) + 1 : null,
  );
  const lastImage = $derived(pages.at(-1)?.preview?.image ?? null);
  const readingImage = $derived(pages[readIndex]?.preview?.image ?? null);
  const readingLabel = $derived.by(() => {
    if (progress?.phase === 'init') return 'Texterkennung wird vorbereitet …';
    if (pages.length > 1) return `Seite ${readIndex + 1} von ${pages.length}`;
    return 'Text wird erkannt …';
  });

  function messageFor(err: unknown): string {
    return err instanceof Error ? err.message : 'Die Rechnung konnte nicht verarbeitet werden.';
  }

  // ---------------------------------------------------------------------------
  // Capturing
  // ---------------------------------------------------------------------------

  function addPages(loaded: ScanPage[], source: PageSource): void {
    // Asks for the pages, not for `target`: after a camera that did not start, or was closed
    // without a photo, the next file is still the first one.
    const startsInvoice = pages.length === 0;
    pages = placePages(pages, loaded, { target, source, assess: steps.assessQuality });
    if (startsInvoice) complete = source === 'file';
    target = 'append';
  }

  /** Goes on with the pages at hand: ask about a doubtful one, wait for more, or read. */
  async function proceed(): Promise<void> {
    if (pages.length === 0) phase = 'start';
    else if (complete && !pages.some(isDoubtful)) await readPages();
    else phase = 'pages';
  }

  function pickFiles(next: CaptureTarget): void {
    target = next;
    fileInput?.click();
  }

  function takePhoto(next: CaptureTarget): void {
    target = next;
    error = null;
    if (plan === 'camera-app') {
      photoInput?.click();
      return;
    }
    if (next === 'new') pages = [];
    phase = 'camera';
  }

  async function loadFiles(files: File[], source: PageSource): Promise<void> {
    if (files.length === 0) return;
    const token = ++run;
    error = null;
    progress = null;
    documentName = source === 'file' && files.length === 1 ? files[0]!.name : null;
    if (target === 'new') pages = [];
    phase = 'reading';
    try {
      const loaded = await steps.filesToPages(files);
      if (token !== run) return;
      addPages(loaded, source);
    } catch (err) {
      if (token !== run) return;
      error = messageFor(err);
    }
    await proceed();
  }

  async function onFilesPicked(event: Event, source: PageSource): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    // Reset so re-selecting the same file fires `change` again.
    input.value = '';
    // A file picker's FileList order is browser-defined, so sort it — otherwise
    // `seite-10.jpg` can land before `seite-2.jpg`.
    await loadFiles(sortFilesByName(files), source);
  }

  async function onPhoto(image: ImageData): Promise<void> {
    const replacing = typeof target === 'number';
    addPages([{ kind: 'image', image }], 'camera');
    if (replacing) await proceed();
  }

  /** Closing never throws pages away: with some at hand it shows them. */
  function closeCamera(): void {
    target = 'append';
    if (pages.length > 0) phase = 'pages';
    else if (resuming) onSkip();
    else phase = 'start';
  }

  function onCameraFailed(err: unknown): void {
    error = messageFor(err);
    target = 'append';
    phase = pages.length > 0 ? 'pages' : 'start';
  }

  async function finish(): Promise<void> {
    complete = true;
    await proceed();
  }

  async function keepPages(): Promise<void> {
    pages = pages.map((page) => ({ ...page, accepted: true }));
    await proceed();
  }

  async function removePage(removed: CapturedPage): Promise<void> {
    pages = pages.filter((page) => page !== removed);
    // The user is putting the invoice together again, so wait for „Fertig".
    complete = false;
    await proceed();
  }

  function addMore(): void {
    if (pages.at(-1)?.source === 'file') pickFiles('append');
    else takePhoto('append');
  }

  function replacePage(page: CapturedPage): void {
    if (page.source === 'file') pickFiles(page.id);
    else takePhoto(page.id);
  }

  let noticeHeading = $state<HTMLElement | null>(null);

  $effect(() => {
    if (notice) void tick().then(() => noticeHeading?.focus());
  });

  onMount(() => {
    if (openCamera && !autoFile && plan === 'at-once') {
      openedByItself = true;
      takePhoto('new');
    }
  });

  // Web Share Target (issue #158): the file may arrive after this component has mounted.
  $effect(() => {
    const file = autoFile;
    if (!file) return;
    untrack(() => {
      target = 'new';
      void loadFiles([file], 'file');
    });
  });

  // ---------------------------------------------------------------------------
  // Drop zone (issue #224). `dragDepth` counts nested enter/leave pairs so the
  // highlight doesn't flicker off while the pointer crosses a child element.
  // ---------------------------------------------------------------------------

  let dragDepth = $state(0);
  const isDragging = $derived(dragDepth > 0);

  function onDropzoneClick(event: MouseEvent): void {
    if (!(event.target as Element).closest('button')) pickFiles('new');
  }

  async function onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    dragDepth = 0;
    target = 'new';
    // Drop order is kept as-is: unlike a file picker's arbitrary FileList, the
    // order the user dropped files in is a choice.
    await loadFiles(Array.from(event.dataTransfer?.files ?? []), 'file');
  }

  // ---------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------

  /**
   * Preprocess → OCR → parse all pages as one invoice. A page already carrying
   * text-layer lines (PDF, issue #278) skips preprocessing and OCR.
   *
   * The walk is in **document** order and produces the preview entries and their line
   * ranges together, so the two cannot drift apart. A text-layer page gets an entry too:
   * without one its lines were attributed to nothing and silently dropped from the
   * review screen (issue #362). An image page past `PREVIEW_MAX_PAGES` gets none, hence
   * no range: it is still recognised, its lines just belong to no page.
   */
  async function readPages(): Promise<void> {
    const token = ++run;
    phase = 'reading';
    error = null;
    progress = null;
    readIndex = 0;
    try {
      const tables = await Promise.all(SUPPORTED_INVOICE_SCHEDULES.map(loadFeeTable));
      const lines: OcrResult[] = [];
      const previews: PagePreview[] = [];
      const ranges: PageLineRange[] = [];
      for (const [i, { page, preview }] of pages.entries()) {
        readIndex = i;
        const start = lines.length;
        const documentPage = i + 1;
        if (page.kind === 'text') {
          lines.push(...page.lines);
          previews.push(createTextPagePreview(documentPage));
        } else {
          const prepared = steps.preprocess(page.image);
          lines.push(...(await steps.recognize(prepared, (p) => (progress = p))));
          if (token !== run) return;
          if (!preview) continue;
          previews.push({ ...preview, documentPage });
        }
        ranges.push({ start, end: lines.length });
      }
      if (token !== run) return;
      onScanned(
        buildScanResult(lines, tables),
        buildScanPreview(previews, lines, ranges, pages.length),
      );
    } catch (err) {
      if (token !== run) return;
      error = messageFor(err);
    }
    startOver();
  }

  function startOver(): void {
    pages = [];
    target = 'new';
    phase = 'start';
  }

  function cancelReading(): void {
    run += 1;
    // Recognition cannot be interrupted, so its worker goes; the next scan starts a new one.
    disposeScanOcr();
    startOver();
  }

  // Frames never outlive the view, and a run still in flight reports to nobody.
  onDestroy(() => {
    run += 1;
    pages = [];
  });
</script>

{#if phase === 'camera'}
  <CameraView
    deps={steps}
    pageCount={pages.length}
    {lastImage}
    {retakeNumber}
    leaveHref={openedByItself && !resuming && pages.length === 0 ? leaveHref : undefined}
    onPhoto={(image) => void onPhoto(image)}
    onDone={() => void finish()}
    onShowPages={() => (phase = 'pages')}
    onPickFiles={() => pickFiles('new')}
    onSkip={resuming ? undefined : onSkip}
    onClose={closeCamera}
    onFailed={onCameraFailed}
  />
{:else if phase === 'pages'}
  <CapturedPages
    {pages}
    onReplace={replacePage}
    onRemove={(page) => void removePage(page)}
    onAdd={addMore}
    onKeep={() => void keepPages()}
    onDone={() => void finish()}
  />
{:else if phase === 'reading'}
  <div class="flex flex-col items-center gap-8 py-2">
    <h2 class="self-start text-xl font-bold tracking-tight">Rechnung wird gelesen</h2>
    {#if readingImage}
      <PageThumbnail image={readingImage} class="max-h-80 w-auto border" />
    {:else}
      <div class="bg-accent text-primary flex size-28 items-center justify-center rounded-2xl">
        <FileTextIcon class="size-12" />
      </div>
    {/if}
    <div class="w-full max-w-md space-y-3">
      {#if documentName}<p class="font-semibold break-all">{documentName}</p>{/if}
      <p role="status" class={cn(!documentName && 'font-semibold')}>{readingLabel}</p>
      <!-- One page gives no measure of how far it is, so the bar only pulses. -->
      <Progress
        aria-label="Fortschritt"
        value={pages.length > 1 ? readIndex + 0.5 : null}
        max={Math.max(pages.length, 1)}
        class={cn('h-2', pages.length <= 1 && 'bg-primary/40 motion-safe:animate-pulse')}
      />
      <p class="text-muted-foreground text-sm">Alles bleibt auf diesem Gerät.</p>
    </div>
    <Button variant="outline" class="h-11 px-4 text-base" onclick={cancelReading}>Abbrechen</Button>
  </div>
{:else}
  <div class="flex flex-col gap-4">
    {#if notice}
      <div class="space-y-1.5">
        <h2
          bind:this={noticeHeading}
          tabindex="-1"
          class="text-xl font-bold tracking-tight outline-none"
        >
          {notice.title}
        </h2>
        <p class="text-muted-foreground">{notice.text}</p>
      </div>
      {#if notice.image}
        <PageThumbnail image={notice.image} class="mx-auto max-h-60 w-auto rounded-md border" />
      {/if}
    {/if}
    <div
      role="presentation"
      onclick={onDropzoneClick}
      ondragenter={(event) => {
        event.preventDefault();
        dragDepth += 1;
      }}
      ondragover={(event) => event.preventDefault()}
      ondragleave={(event) => {
        event.preventDefault();
        dragDepth = Math.max(0, dragDepth - 1);
      }}
      ondrop={onDrop}
      class={cn(
        'flex flex-col items-center gap-5 rounded-xl border-2 border-dashed p-7 text-center transition-colors pointer-coarse:border-0 pointer-coarse:p-0',
        isDragging ? 'border-primary bg-primary/5' : 'border-border',
      )}
    >
      <div class="flex flex-col items-center gap-3 pointer-coarse:hidden">
        <div
          class={cn(
            'flex size-11 items-center justify-center rounded-full transition-colors',
            isDragging ? 'bg-primary text-primary-foreground' : 'bg-accent text-primary',
          )}
        >
          <ScanIcon class="size-5.5" />
        </div>
        <p class="font-semibold">Rechnung hierher ziehen oder auswählen</p>
      </div>
      <div class="flex w-full flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-center">
        <Button
          variant={plan === 'on-click' ? 'outline' : 'default'}
          class="h-12 px-5 text-base"
          onclick={() => takePhoto('new')}
        >
          <CameraIcon class="size-5" />
          Rechnung fotografieren
        </Button>
        <Button
          variant={plan === 'on-click' ? 'default' : 'outline'}
          class="h-12 px-5 text-base"
          onclick={() => pickFiles('new')}
        >
          <FileIcon class="size-5" />
          PDF oder Bild wählen
        </Button>
        <Button variant="outline" class="h-12 px-5 text-base" onclick={onSkip}>
          <PencilIcon class="size-5" />
          {resuming ? 'Zurück zur Rechnung' : 'Von Hand eintragen'}
        </Button>
      </div>
    </div>
    <p class="text-muted-foreground text-sm">
      Mehrere Seiten sind möglich. Gelesen wird auf diesem Gerät, das Bild verlässt es nie und wird
      danach verworfen.
    </p>
  </div>
{/if}

<!-- Outside the phases: the camera and the page overview open them too. `multiple`: a
multi-sheet paper invoice is often several photos, and they belong to one invoice. Mixed
selections (photos + a PDF) flatten into one page sequence. -->
<input
  bind:this={fileInput}
  type="file"
  accept="image/*,application/pdf"
  multiple
  tabindex="-1"
  class="sr-only"
  aria-label="Rechnungsdateien (Bilder oder PDFs)"
  onchange={(event) => onFilesPicked(event, 'file')}
/>
{#if plan === 'camera-app'}
  <input
    bind:this={photoInput}
    type="file"
    accept="image/*"
    capture="environment"
    tabindex="-1"
    class="sr-only"
    aria-label="Foto aus der Kamera-App"
    onchange={(event) => onFilesPicked(event, 'camera')}
  />
{/if}

{#if error}
  <Alert variant="destructive">
    <AlertDescription>{error}</AlertDescription>
  </Alert>
{/if}

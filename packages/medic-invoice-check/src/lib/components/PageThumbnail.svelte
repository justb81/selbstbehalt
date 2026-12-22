<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- One captured page as a small picture. Decorative: the text next to it names the page. -->
<script lang="ts">
  import { cn } from '@selbstbehalt/ui/utils';

  let { image, class: className }: { image: ImageData; class?: string } = $props();

  let canvas = $state<HTMLCanvasElement | null>(null);

  $effect(() => {
    if (!canvas) return;
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')?.putImageData(image, 0, 0);
  });
</script>

<canvas bind:this={canvas} aria-hidden="true" class={cn('block h-auto max-w-full', className)}
></canvas>

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  One way to reach a practice or a billing service: a row in a card that opens the phone,
  the mail app or, in a tab of its own, a website.
-->
<script lang="ts">
  import type { Component } from 'svelte';

  let {
    label,
    text,
    href,
    icon: Icon,
    website = false,
  }: {
    label: string;
    text: string;
    href: string;
    icon: Component<{ class?: string; 'aria-hidden'?: 'true' }>;
    website?: boolean;
  } = $props();
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- leaves the app -->
<a
  {href}
  target={website ? '_blank' : undefined}
  rel={website ? 'noopener noreferrer' : undefined}
  class="flex min-h-14 items-center justify-between gap-3 border-b border-border px-4 py-2 text-foreground no-underline last:border-b-0 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
>
  <span class="min-w-0">
    <span class="block text-sm text-muted-foreground">{label}</span>
    <span class="block break-words">{text}</span>
  </span>
  <Icon class="size-5 shrink-0 text-primary" aria-hidden="true" />
</a>

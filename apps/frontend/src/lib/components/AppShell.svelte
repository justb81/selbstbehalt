<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import SettingsIcon from '@lucide/svelte/icons/settings';
  import type { Snippet } from 'svelte';

  import BottomNav from './BottomNav.svelte';
  import Breadcrumbs from './Breadcrumbs.svelte';
  import Nav from './Nav.svelte';
  import PwaStatus from './PwaStatus.svelte';
  import { Toaster } from '#lib/components/ui/sonner/index.js';

  let { children }: { children: Snippet } = $props();
</script>

<!-- pb-16 sm:pb-0: reserve space for the fixed mobile bottom nav -->
<div class="flex flex-col min-h-dvh pb-16 sm:pb-0">
  <a
    href="#main-content"
    class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:no-underline"
  >
    Zum Inhalt springen
  </a>

  <PwaStatus />
  <Toaster richColors />

  <header
    class="fixed top-0 left-0 right-0 z-50 h-14 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 flex items-center gap-x-5 px-4"
  >
    <a class="text-lg font-bold text-primary no-underline" href={resolve('/')}>selbstbehalt</a>
    <Nav />
    <a
      href={resolve('/settings')}
      aria-label="Einstellungen"
      aria-current={page.url.pathname === '/settings' ? 'page' : undefined}
      class="-mr-2 ml-auto flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary aria-[current=page]:text-primary"
    >
      <SettingsIcon class="size-5" aria-hidden="true" />
    </a>
  </header>

  <main
    id="main-content"
    tabindex="-1"
    class="pt-14 flex-1 w-full max-w-screen-xl mx-auto px-4 py-5 bg-background focus:outline-none"
  >
    <!-- Same container grid as every page's content wrapper so the breadcrumb
         is flush-left with the page's h1. -->
    <div class="container mx-auto max-w-5xl sm:px-4">
      <Breadcrumbs />
    </div>
    {@render children()}
  </main>

  <footer class="border-t border-border bg-muted py-4 text-center text-sm text-muted-foreground">
    <p class="m-0">selbstbehalt · PKV Manager</p>
  </footer>

  <BottomNav />
</div>

<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { cn } from '@selbstbehalt/ui/utils';
  import { isActive, navItems } from '#lib/nav-items.js';
  import ScanLineIcon from '@lucide/svelte/icons/scan-line';

  // The sections flank the center FAB, two on each side.
  const leftItems = navItems.slice(0, 2);
  const rightItems = navItems.slice(2);
</script>

<!-- Mobile-only bottom tab bar — hidden on sm+ (Nav handles desktop). -->
<nav
  aria-label="Mobile Navigation"
  class="sm:hidden fixed bottom-0 left-0 right-0 z-50 h-16 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60"
>
  <div class="flex items-stretch justify-around h-full">
    {#each leftItems as item (item.href)}
      {@const active = isActive(item.href, page.url.pathname)}
      {@const Icon = item.icon}
      <a
        href={resolve(item.href)}
        aria-current={active ? 'page' : undefined}
        class={cn(
          'flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium no-underline transition-colors',
          active ? 'text-primary' : 'text-muted-foreground',
        )}
      >
        <Icon class="size-5 shrink-0" />
        <span>{item.label}</span>
      </a>
    {/each}

    <!-- Center FAB: prominent global capture action -->
    <a
      href={resolve('/invoices/new')}
      aria-label="Rechnung erfassen"
      class="flex flex-col items-center justify-center -mt-4 mx-2"
    >
      <span
        class="flex items-center justify-center size-14 rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 transition-colors"
      >
        <ScanLineIcon class="size-6 shrink-0" />
      </span>
      <span class="text-xs font-medium text-muted-foreground mt-0.5">Erfassen</span>
    </a>

    {#each rightItems as item (item.href)}
      {@const active = isActive(item.href, page.url.pathname)}
      {@const Icon = item.icon}
      <a
        href={resolve(item.href)}
        aria-current={active ? 'page' : undefined}
        class={cn(
          'flex flex-1 flex-col items-center justify-center gap-1 py-2 text-xs font-medium no-underline transition-colors',
          active ? 'text-primary' : 'text-muted-foreground',
        )}
      >
        <Icon class="size-5 shrink-0" />
        <span>{item.label}</span>
      </a>
    {/each}
  </div>
</nav>

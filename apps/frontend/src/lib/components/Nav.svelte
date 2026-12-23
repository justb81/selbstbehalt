<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { cn } from '@selbstbehalt/ui/utils';
  import { isActive, navItems } from '#lib/nav-items.js';
  import ScanLineIcon from '@lucide/svelte/icons/scan-line';
</script>

<!-- Desktop top navigation — hidden on mobile (BottomNav handles mobile). -->
<nav aria-label="Hauptnavigation" class="hidden sm:flex items-center gap-1 ml-auto sm:ml-0">
  {#each navItems as item (item.href)}
    {@const active = isActive(item.href, page.url.pathname)}
    <a
      href={resolve(item.href)}
      aria-current={active ? 'page' : undefined}
      class={cn(
        'inline-block px-3 py-2 rounded-md text-sm font-medium no-underline transition-colors',
        active
          ? 'bg-primary/5 text-primary font-semibold'
          : 'text-muted-foreground hover:bg-primary/10 hover:text-primary',
      )}
    >
      {item.label}
    </a>
  {/each}

  <!-- Global capture shortcut -->
  <a
    href={resolve('/invoices/new')}
    class="inline-flex items-center gap-1.5 ml-1 px-3 py-2 rounded-md text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 transition-colors no-underline"
  >
    <ScanLineIcon class="size-4 shrink-0" />
    Erfassen
  </a>
</nav>

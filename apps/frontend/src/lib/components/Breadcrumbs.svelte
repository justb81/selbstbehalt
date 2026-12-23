<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Global, route-based breadcrumb trail (issue #133): a single component rendered
  once in the AppShell, above every page's h1. Pattern: `Bereich › Objekt ›
  Aktion`, one separator (the shadcn chevron). Top-level pages (start page,
  section lists, /stats, /settings) show no trail — the top-bar brand + nav
  already anchor those. The object crumb shows the real entity name via the
  breadcrumbEntity store (a detail page sets it once its data loads); a generic
  fallback covers the brief window before that.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { BENEFIT_CATEGORY_LABELS, type BenefitCategory } from '@selbstbehalt/shared';
  import { breadcrumbEntity, type BreadcrumbEntity } from '#lib/stores/breadcrumb.js';
  import { navItems } from '#lib/nav-items.js';
  import * as Breadcrumb from '#lib/components/ui/breadcrumb/index.js';

  // Kit 3 dropped `base`; derive it from the resolved root ("/" → "", "/x/" → "/x").
  const base = resolve('/').slice(0, -1);

  type Crumb = { label: string; href?: string };

  // Route segment metadata for building human-readable breadcrumb trails. Only
  // sections with sub-routes need an entry; single-segment sections (stats,
  // settings) never render a trail so they are intentionally omitted.
  // `newLabel` is only set for sections that have a `/new` route (issue #461), `parent`
  // only for those whose list is part of another section.
  type SectionMeta = { entityFallback: string; newLabel?: string; parent?: Crumb };

  /** „Nach Praxis" lists the practices and the billing services. */
  const byPractice: Crumb = { label: 'Rechnungen', href: '/invoices?group=provider' };

  /** Persons and contracts are listed together. */
  const family: Crumb = { label: 'Familie', href: '/family' };

  const sectionMeta: Record<string, SectionMeta> = {
    invoices: { entityFallback: 'Rechnung', newLabel: 'Neue Rechnung' },
    contracts: { entityFallback: 'Vertrag', newLabel: 'Neuer Vertrag', parent: family },
    persons: { entityFallback: 'Person', newLabel: 'Neue Person', parent: family },
    providers: { entityFallback: 'Praxis', parent: byPractice },
    'billing-services': { entityFallback: 'Abrechnungsstelle', parent: byPractice },
  };

  const actionLabels: Record<string, string> = {
    edit: 'Bearbeiten',
    submit: 'Einreichen',
    refund: 'Abrechnung',
    premiums: 'Neue Beiträge',
    benefits: 'Leistungen',
    bre: 'Rückerstattung',
  };

  function buildCrumbs(pathname: string, entity: BreadcrumbEntity | null): Crumb[] {
    const parts = pathname.split('/').filter(Boolean);
    // /family/persons/[id] reads like /invoices/[id], one level further down.
    const prefix = parts[0] === 'family' ? `/${parts.shift()}` : '';
    if (parts.length < 2) return []; // start page, section lists, /stats, /settings — no trail

    const section = parts[0]!;
    const id = parts[1]!;
    const action = parts[2]; // string | undefined

    const meta = sectionMeta[section];
    const list = meta?.parent ?? navItems.find((item) => item.href === `/${section}`);
    if (!meta || !list) return [];

    const crumbs: Crumb[] = [{ label: list.label, href: list.href }];

    if (id === 'new') {
      // Without a `newLabel` the section has no `/new` route: fall through and
      // let the id crumb render, rather than inventing an action label.
      if (meta.newLabel !== undefined) {
        crumbs.push({ label: meta.newLabel });
        return crumbs;
      }
    }

    // The real object name once the detail page has loaded it (keyed by the
    // [id] segment so a previous page's label can't leak in); generic until then.
    const shown = entity?.id === id ? entity : null;
    const objectLabel = shown?.label ?? meta.entityFallback;
    if (action === undefined) return [...crumbs, { label: objectLabel }];
    crumbs.push({ label: objectLabel, href: `${prefix}/${section}/${id}` });

    // A Tarifbaustein has a page of its own below its person: /family/persons/[id]/components/[…].
    if (action === 'components') {
      const component = shown?.part ?? 'Baustein';
      const below = parts[4];
      if (below === undefined) return [...crumbs, { label: component }];
      const href = `${prefix}/${parts.slice(0, 4).join('/')}`;
      crumbs.push({ label: component, href });
      const label = actionLabels[below] ?? below;
      // …/benefits/[category]: one Leistungsbereich of its benefits.
      const area = parts[5];
      if (area === undefined) return [...crumbs, { label }];
      return [
        ...crumbs,
        { label, href: `${href}/${below}` },
        { label: BENEFIT_CATEGORY_LABELS[area as BenefitCategory] ?? 'Leistungsbereich' },
      ];
    }
    return [...crumbs, { label: actionLabels[action] ?? action }];
  }

  const crumbs = $derived(buildCrumbs(page.url.pathname, $breadcrumbEntity));
</script>

{#if crumbs.length > 0}
  <!-- Sits inside the page-grid wrapper (AppShell); the page container's own
       top padding provides the gap to the h1, so no bottom margin here. -->
  <Breadcrumb.Root class="pt-1">
    <Breadcrumb.List>
      {#each crumbs as crumb, i (i)}
        <Breadcrumb.Item class="min-w-0">
          {#if crumb.href}
            <Breadcrumb.Link href={`${base}${crumb.href}`}>{crumb.label}</Breadcrumb.Link>
          {:else}
            <Breadcrumb.Page class="min-w-0">{crumb.label}</Breadcrumb.Page>
          {/if}
        </Breadcrumb.Item>
        {#if i < crumbs.length - 1}
          <Breadcrumb.Separator />
        {/if}
      {/each}
    </Breadcrumb.List>
  </Breadcrumb.Root>
{/if}

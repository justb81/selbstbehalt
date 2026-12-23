// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The app's top-level sections, shared by the desktop `Nav`, the mobile
// `BottomNav` and the `Breadcrumbs`.

import ChartBarIcon from '@lucide/svelte/icons/chart-bar';
import FileBadgeIcon from '@lucide/svelte/icons/file-badge';
import HouseIcon from '@lucide/svelte/icons/house';
import ReceiptIcon from '@lucide/svelte/icons/receipt';
import SettingsIcon from '@lucide/svelte/icons/settings';
import UserCheckIcon from '@lucide/svelte/icons/user-check';
import UsersIcon from '@lucide/svelte/icons/users';

/** Daily-goal sections, shown directly in both navigation bars. */
export const primaryItems = [
  { href: '/', label: 'Heute', icon: HouseIcon },
  { href: '/invoices', label: 'Rechnungen', icon: ReceiptIcon },
  { href: '/stats', label: 'Auswertung', icon: ChartBarIcon },
] as const;

/** Seldom-visited sections, behind „Mehr". */
export const overflowItems = [
  { href: '/persons', label: 'Personen', icon: UsersIcon },
  { href: '/contracts', label: 'Verträge', icon: FileBadgeIcon },
  { href: '/insured', label: 'Versicherte', icon: UserCheckIcon },
  { href: '/settings', label: 'Einstellungen', icon: SettingsIcon },
] as const;

/**
 * Whether `pathname` lies in the section at `href`; the root only matches itself. The
 * practices and billing services belong to the invoices, whose list leads to them.
 */
export function isActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/';
  if (href === '/invoices' && /^\/(?:providers|billing-services)\//.test(pathname)) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The app's sections, shared by the desktop `Nav`, the mobile `BottomNav` and the
// `Breadcrumbs`. The settings are no section, the header links to them.

import ChartBarIcon from '@lucide/svelte/icons/chart-bar';
import HouseIcon from '@lucide/svelte/icons/house';
import ReceiptIcon from '@lucide/svelte/icons/receipt';
import UsersIcon from '@lucide/svelte/icons/users';

export const navItems = [
  { href: '/', label: 'Heute', icon: HouseIcon },
  { href: '/invoices', label: 'Rechnungen', icon: ReceiptIcon },
  { href: '/stats', label: 'Auswertung', icon: ChartBarIcon },
  { href: '/family', label: 'Familie', icon: UsersIcon },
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

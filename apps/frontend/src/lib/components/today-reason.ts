// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import type { TodayReason } from '#lib/utils/today-tasks.js';

/** Colour of a reason on the start page. The text always says it too. */
export const REASON_CLASS: Record<TodayReason['tone'], string> = {
  danger: 'font-medium text-destructive',
  warning: 'font-medium text-warning',
  positive: 'font-medium text-emerald-700 dark:text-emerald-400',
  muted: 'text-muted-foreground',
};

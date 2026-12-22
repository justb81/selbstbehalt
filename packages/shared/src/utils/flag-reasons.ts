// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// A position can violate several rules at once, but `flag_reason` is a single text
// column. One reason per line keeps the individual findings recoverable — the
// question to the practice (§5.2) lists them one by one and drops duplicates that
// a cross-position rule leaves on every position involved.

/** Joins the reasons a position was flagged for; `null` when there are none. */
export function joinFlagReasons(reasons: readonly string[]): string | null {
  return reasons.length > 0 ? reasons.join('\n') : null;
}

/** The individual reasons of a stored `flag_reason`. */
export function splitFlagReasons(flagReason: string | null | undefined): string[] {
  return (flagReason ?? '')
    .split('\n')
    .map((reason) => reason.trim())
    .filter((reason) => reason !== '');
}

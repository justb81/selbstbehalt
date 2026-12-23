// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Practices and the invoices linked to them (docs/architecture.md §5.5, issue #361).
//
// An invoice names its practice; the name finds the practice or creates it, so nobody has
// to maintain a list before capturing. `invoices.provider_name` always equals the name of
// the linked practice, which is why every rename goes through this module.

import {
  isMisspelledProvider,
  providerNameKey,
  type InvoiceUpdatePayload,
  type Provider,
  type ProviderType,
} from '@selbstbehalt/shared';
import { asc, eq, sql } from 'drizzle-orm';

import type { Executor } from '../db/client.js';
import { invoices, providerAliases, providers } from '../db/schema.js';
import { findById } from './db-helpers.js';

export type ProviderRow = typeof providers.$inferSelect;

/** All practices with their spellings and invoice counts, in the order of their names. */
export function loadProviders(db: Executor): Provider[] {
  const aliases = new Map<string, string[]>();
  for (const { provider_id, alias } of db
    .select()
    .from(providerAliases)
    .orderBy(asc(providerAliases.alias))
    .all()) {
    aliases.set(provider_id, [...(aliases.get(provider_id) ?? []), alias]);
  }
  const counts = new Map(
    db
      .select({ id: invoices.provider_id, count: sql<number>`count(*)` })
      .from(invoices)
      .groupBy(invoices.provider_id)
      .all()
      .map(({ id, count }) => [id, count]),
  );
  return db
    .select()
    .from(providers)
    .all()
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map((row) => ({
      ...row,
      aliases: aliases.get(row.id) ?? [],
      invoice_count: counts.get(row.id) ?? 0,
    }));
}

/** The practice of exactly this name, however it is typed. */
export function findProviderByName(db: Executor, name: string): ProviderRow | undefined {
  const key = providerNameKey(name);
  return db
    .select()
    .from(providers)
    .all()
    .find((provider) => providerNameKey(provider.name) === key);
}

function findProviderByAlias(db: Executor, name: string): ProviderRow | undefined {
  const row = db
    .select()
    .from(providerAliases)
    .where(eq(providerAliases.alias_key, providerNameKey(name)))
    .get();
  return row && findById(db, providers, row.provider_id);
}

/**
 * Remember a spelling. The latest one counts if another practice had it before; the name
 * of a practice is never a spelling of another one.
 */
export function learnAlias(db: Executor, provider: ProviderRow, alias: string): void {
  const alias_key = providerNameKey(alias);
  if (alias_key === '' || findProviderByName(db, alias)) return;
  const values = { alias_key, provider_id: provider.id, alias: alias.trim() };
  db.insert(providerAliases)
    .values(values)
    .onConflictDoUpdate({ target: providerAliases.alias_key, set: values })
    .run();
}

/**
 * Rename a practice on all its invoices. A misread name stays known as a spelling; a
 * wholly different one does not, as it may be the letterhead of a billing service.
 */
export function renameProvider(db: Executor, provider: ProviderRow, name: string): ProviderRow {
  const renamed = db
    .update(providers)
    .set({ name })
    .where(eq(providers.id, provider.id))
    .returning()
    .get()!;
  db.update(invoices)
    .set({ provider_name: name })
    .where(eq(invoices.provider_id, provider.id))
    .run();
  db.delete(providerAliases)
    .where(eq(providerAliases.alias_key, providerNameKey(name)))
    .run();
  if (isMisspelledProvider(provider.name, name)) learnAlias(db, renamed, provider.name);
  return renamed;
}

const invoiceCountOf = (db: Executor, providerId: string): number =>
  db
    .select({ count: sql<number>`count(*)` })
    .from(invoices)
    .where(eq(invoices.provider_id, providerId))
    .get()!.count;

function resolveProvider(
  db: Executor,
  name: string,
  { provider_type, rename_provider }: ProviderHints,
  current: ProviderRow | undefined,
): ProviderRow {
  if (current && providerNameKey(current.name) === providerNameKey(name)) {
    // Capitals, dots, blanks.
    return current.name === name ? current : renameProvider(db, current, name);
  }
  const known = findProviderByName(db, name) ?? findProviderByAlias(db, name);
  if (known) return known;
  // The only invoice of a practice corrects its name instead of leaving it behind.
  if (current && (rename_provider || invoiceCountOf(db, current.id) === 1)) {
    return renameProvider(db, current, name);
  }
  return db.insert(providers).values({ name, provider_type }).returning().get();
}

/** What a request says about the practice besides its name. */
type ProviderHints = Pick<
  InvoiceUpdatePayload,
  'provider_type' | 'provider_alias' | 'rename_provider'
>;

/** The practice an invoice belongs to by its name; `current` is the one it had so far. */
export function assignProvider(
  db: Executor,
  name: string,
  hints: ProviderHints,
  current?: ProviderRow,
): ProviderRow {
  const provider = resolveProvider(db, name, hints, current);
  if (hints.provider_alias) learnAlias(db, provider, hints.provider_alias);
  return provider;
}

/**
 * Hand the invoices and spellings of `source` over to `target` and delete it. The contact
 * details of `target` win, but nothing someone entered is lost where it has none.
 */
export function mergeProviders(db: Executor, target: ProviderRow, source: ProviderRow): void {
  db.update(invoices)
    .set({ provider_id: target.id, provider_name: target.name })
    .where(eq(invoices.provider_id, source.id))
    .run();
  db.update(providerAliases)
    .set({ provider_id: target.id })
    .where(eq(providerAliases.provider_id, source.id))
    .run();
  db.update(providers)
    .set({
      provider_type: target.provider_type ?? source.provider_type,
      phone: target.phone ?? source.phone,
      email: target.email ?? source.email,
      notes: [target.notes, source.notes].filter(Boolean).join('\n') || null,
    })
    .where(eq(providers.id, target.id))
    .run();
  db.delete(providers).where(eq(providers.id, source.id)).run();
  learnAlias(db, target, source.name);
}

/** The kind stated last is the preset for the next invoice. */
export function rememberType(
  db: Executor,
  providerId: string,
  provider_type: ProviderType | null | undefined,
): void {
  if (!provider_type) return;
  db.update(providers).set({ provider_type }).where(eq(providers.id, providerId)).run();
}

/**
 * Drop a practice that lost its last invoice, unless someone entered something about it.
 * Nearly always it is a misread name, which its successor then remembers.
 */
export function removeIfUnused(db: Executor, providerId: string, successor?: ProviderRow): void {
  const provider = findById(db, providers, providerId);
  if (!provider || provider.phone || provider.email || provider.notes) return;
  if (invoiceCountOf(db, providerId) > 0) return;
  db.delete(providers).where(eq(providers.id, providerId)).run();
  if (successor && isMisspelledProvider(provider.name, successor.name)) {
    learnAlias(db, successor, provider.name);
  }
}

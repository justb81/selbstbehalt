// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Integration tests for /api/export/db + /api/import/db (#14). Real on-disk
// SQLite files are used (in a temp dir) so the export snapshot, the pre-overwrite
// backup and the round-trip data identity are exercised end to end.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDb, type DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { contracts, insuredPersons, invoiceStatusEvents, invoices, persons } from '../db/schema.js';

let tmp: string;
const handles: DbHandle[] = [];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'selbstbehalt-backup-'));
});

afterEach(() => {
  for (const handle of handles) {
    if (handle.sqlite.open) handle.sqlite.close();
  }
  handles.length = 0;
  rmSync(tmp, { recursive: true, force: true });
});

/** Build a migrated app backed by a real SQLite file under the temp dir. */
function makeApp(name: string) {
  const dbPath = join(tmp, name);
  const handle = createDb(dbPath);
  handles.push(handle);
  runMigrations(handle);
  const app = createApp({ db: handle.db, config: loadConfig({ DATABASE_PATH: dbPath }) });
  return { handle, app, dbPath };
}

/**
 * Seed one Person → Vertrag → versicherte Person → Rechnung chain, including an
 * `invoice_status_events` row. Every invoice created through the API carries at
 * least one status event (`invoices.ts` appends an initial 'neu' event on
 * create), so seeding one here mirrors a real, API-populated database — and
 * makes the import round-trip actually exercise that table.
 */
function seedChain(handle: DbHandle, insurer: string): string {
  const db = handle.db;
  const personId = db
    .insert(persons)
    .values({ name: `Inhaber ${insurer}` })
    .returning()
    .get().id;
  const contractId = db
    .insert(contracts)
    .values({
      policyholder_id: personId,
      insurer_name: insurer,
      type: 'vollversicherung',
      start_date: '2024-01-01',
    })
    .returning()
    .get().id;
  const insuredPersonId = db
    .insert(insuredPersons)
    .values({ contract_id: contractId, person_id: personId, monthly_premium: 200 })
    .returning()
    .get().id;
  const invoiceId = db
    .insert(invoices)
    .values({
      insured_person_id: insuredPersonId,
      invoice_date: '2026-06-01',
      provider_name: 'Dr. Müller',
      total_amount: 85,
      eligible_amount: 62.5,
    })
    .returning()
    .get().id;
  db.insert(invoiceStatusEvents)
    .values({ invoice_id: invoiceId, track: 'review', status: 'neu', note: 'angelegt' })
    .run();
  return contractId;
}

describe('GET /api/export/db', () => {
  it('streams a valid SQLite file as an attachment', async () => {
    const source = makeApp('source.sqlite');
    seedChain(source.handle, 'DKV');

    const res = await source.app.request('/api/export/db');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('sqlite');
    expect(res.headers.get('content-disposition')).toContain('attachment');

    const bytes = Buffer.from(await res.arrayBuffer());
    // The serialized snapshot starts with the SQLite file magic.
    expect(bytes.subarray(0, 16).toString('latin1')).toBe('SQLite format 3\0');
    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});

describe('POST /api/import/db', () => {
  async function exportBytes(app: ReturnType<typeof makeApp>['app']): Promise<Uint8Array> {
    const res = await app.request('/api/export/db');
    return new Uint8Array(await res.arrayBuffer());
  }

  it('round-trips: export → fresh DB → import yields identical data', async () => {
    const source = makeApp('source.sqlite');
    seedChain(source.handle, 'DKV');
    const bytes = await exportBytes(source.app);

    // A separate database with *different* data that the import must replace.
    const target = makeApp('target.sqlite');
    seedChain(target.handle, 'Allianz');

    const res = await target.app.request('/api/import/db?confirm=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sqlite3' },
      body: bytes,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: 'ok', tables_imported: 8 });
    expect(body.rows_imported).toBeGreaterThan(0);

    // A safety backup of the pre-import target was written next to the live DB —
    // reported by file name only, never as a server path (#411).
    expect(body.backup_file).toMatch(/^target\.sqlite\.bak-/);
    expect(body.backup_file).not.toContain('/');
    expect(existsSync(join(tmp, body.backup_file))).toBe(true);

    // The target now serves exactly the source's data — and only that.
    const sourceContracts = await (await source.app.request('/api/contracts')).json();
    const targetContracts = await (await target.app.request('/api/contracts')).json();
    expect(targetContracts).toEqual(sourceContracts);
    expect(targetContracts.map((c: { insurer_name: string }) => c.insurer_name)).toEqual(['DKV']);

    const sourceInvoices = await (await source.app.request('/api/invoices')).json();
    const targetInvoices = await (await target.app.request('/api/invoices')).json();
    expect(targetInvoices).toEqual(sourceInvoices);
  });

  it('restores the invoice status-event audit trail without orphaning the target', async () => {
    // The source's audit trail must survive the export→import round-trip
    // (Art. 20 portability), and — because the target already holds its own
    // invoices *with* status events (the real shape of any API-populated DB) —
    // reloading the invoices table without also reloading invoice_status_events
    // would leave the target's events dangling and the final foreign_key_check
    // would roll the whole import back with a 422.
    const source = makeApp('source.sqlite');
    seedChain(source.handle, 'DKV');
    const bytes = await exportBytes(source.app);

    const target = makeApp('target.sqlite');
    seedChain(target.handle, 'Allianz');

    const res = await target.app.request('/api/import/db?confirm=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sqlite3' },
      body: bytes,
    });
    expect(res.status).toBe(200);

    // The target now holds exactly the source's audit trail — no orphans, no loss.
    const sourceEvents = source.handle.db.select().from(invoiceStatusEvents).all();
    const targetEvents = target.handle.db.select().from(invoiceStatusEvents).all();
    expect(sourceEvents).toHaveLength(1);
    expect(targetEvents).toEqual(sourceEvents);
  });

  it('accepts an application/octet-stream upload', async () => {
    const source = makeApp('source.sqlite');
    seedChain(source.handle, 'DKV');
    const bytes = await exportBytes(source.app);

    const target = makeApp('target.sqlite');
    const res = await target.app.request('/api/import/db?confirm=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
    expect(res.status).toBe(200);
    const targetContracts = await (await target.app.request('/api/contracts')).json();
    expect(targetContracts).toHaveLength(1);
  });

  it('refuses a form upload even from the same origin (#404)', async () => {
    // A cross-site `<form>` post is already stopped by the CSRF middleware
    // (403, see middleware/csrf.test.ts). Refusing the content type here too
    // makes the destructive path unreachable by a form at all — so the header
    // below, which vouches for the request, does not help it either.
    const source = makeApp('source.sqlite');
    seedChain(source.handle, 'DKV');
    const bytes = await exportBytes(source.app);

    const target = makeApp('target.sqlite');
    seedChain(target.handle, 'Allianz');
    const form = new FormData();
    form.append('file', new File([bytes], 'backup.sqlite', { type: 'application/x-sqlite3' }));

    const res = await target.app.request('/api/import/db?confirm=true', {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'same-origin' },
      body: form,
    });
    expect(res.status).toBe(415);

    // The existing data survived the rejected import.
    const targetContracts = await (await target.app.request('/api/contracts')).json();
    expect(targetContracts.map((c: { insurer_name: string }) => c.insurer_name)).toEqual([
      'Allianz',
    ]);
  });

  it('refuses without the ?confirm=true guard', async () => {
    const source = makeApp('source.sqlite');
    seedChain(source.handle, 'DKV');
    const bytes = await exportBytes(source.app);

    const target = makeApp('target.sqlite');
    const res = await target.app.request('/api/import/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sqlite3' },
      body: bytes,
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('confirm=true');
  });

  it('rejects a non-SQLite upload with 400', async () => {
    const target = makeApp('target.sqlite');
    const res = await target.app.request('/api/import/db?confirm=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sqlite3' },
      body: new TextEncoder().encode('this is not a database'),
    });
    expect(res.status).toBe(400);
  });

  it('rejects an incompatible schema (422) and leaves the data untouched', async () => {
    // A valid SQLite file, but without the app's tables.
    const foreignPath = join(tmp, 'foreign.sqlite');
    const foreign = new BetterSqlite3(foreignPath);
    foreign.exec('CREATE TABLE unrelated (x INTEGER)');
    const foreignBytes = foreign.serialize();
    foreign.close();

    const target = makeApp('target.sqlite');
    seedChain(target.handle, 'Allianz');

    const res = await target.app.request('/api/import/db?confirm=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sqlite3' },
      body: foreignBytes,
    });
    expect(res.status).toBe(422);

    // The existing data survived the rejected import.
    const targetContracts = await (await target.app.request('/api/contracts')).json();
    expect(targetContracts.map((c: { insurer_name: string }) => c.insurer_name)).toEqual([
      'Allianz',
    ]);
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Fakes shared by the offline and PWA tests.

import { OfflineQueue, createMemoryStore } from './queue.js';

/** An in-memory write queue with sequential ids and a fixed clock. */
export function makeQueue(): OfflineQueue {
  let counter = 0;
  return new OfflineQueue(createMemoryStore(), {
    newId: () => `id-${++counter}`,
    now: () => '2026-06-28T00:00:00.000Z',
  });
}

/** A minimal in-memory Cache keyed by request URL. */
export function fakeCache() {
  const store = new Map<string, Response>();
  const key = (request: Request | string) => (typeof request === 'string' ? request : request.url);
  return {
    store,
    async match(request: Request | string) {
      return store.get(key(request));
    },
    async put(request: Request | string, response: Response) {
      store.set(key(request), response);
    },
    async delete(request: Request | string) {
      return store.delete(key(request));
    },
  };
}

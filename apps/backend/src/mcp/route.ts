// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// `/api/mcp` — the Model Context Protocol endpoint over Streamable HTTP (#212).
// Stateless: every request gets a fresh server instance and its response ends
// with the answer (plain JSON, or a single SSE event for 2025-era clients), so
// there is no session store and no long-lived stream.

import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { Hono } from 'hono';

import { mcpKeyAuth } from '../middleware/auth.js';
import { registerTools, type ApiRequest } from './tools.js';

const INSTRUCTIONS = `selbstbehalt verwaltet private Krankenversicherungen (PKV): Personen, Verträge,
versicherte Personen und Arztrechnungen mit Positionen. Rechnungen laufen auf vier unabhängigen
Status-Tracks (Prüfung, Klärung mit der Praxis, Zahlung, Einreichung). Beträge sind EUR,
Datumswerte JJJJ-MM-TT. Vor create_invoice oder update_invoice die Positionen mit check_invoice
prüfen und die Beanstandungen als flag_reason übernehmen, eine je Zeile. Eine korrigierte Rechnung
der Praxis ersetzt den Inhalt der bisherigen (update_invoice), sie wird nicht neu angelegt.`;

export interface McpRouteDeps {
  mcpApiKey: string;
  request: ApiRequest;
}

export function createMcpRoute({ mcpApiKey, request }: McpRouteDeps) {
  const handler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'selbstbehalt', version: '1.0.0' },
      { instructions: INSTRUCTIONS },
    );
    registerTools(server, request);
    return server;
  });

  return new Hono().use('*', mcpKeyAuth(mcpApiKey)).all('/', (c) => handler.fetch(c.req.raw));
}

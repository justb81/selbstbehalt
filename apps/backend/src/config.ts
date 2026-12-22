// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Structured configuration sourced from environment variables (§5.4). Parsing is
// centralised here so the rest of the app receives a validated, typed `Config`
// and never touches `process.env` directly.

import { readFileSync } from 'node:fs';

import { z } from 'zod';

/** Shortest accepted MCP key — the MCP route may be the only thing facing the internet. */
export const MCP_API_KEY_MIN_LENGTH = 32;

const configSchema = z.object({
  /** HTTP port the Hono server listens on (§5.1: 8080). */
  PORT: z.coerce.number().int().positive().default(8080),

  /**
   * Path to the SQLite database file. `:memory:` is honoured for ephemeral
   * runs (and tests). Defaults to a local dev path; Docker overrides it.
   */
  DATABASE_PATH: z.string().min(1).default('data/db/pkv.sqlite'),

  /**
   * Optional `X-API-Key` shared secret. When empty/unset the API-key check is
   * disabled (pure home-network operation behind a reverse proxy — §7.3).
   */
  API_KEY: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),

  /**
   * Comma-separated list of allowed CORS origins, or `*` for any. Defaults to
   * `*` since the server is meant to run on a trusted home network.
   */
  CORS_ORIGINS: z.string().default('*'),

  /** Serve the MCP endpoint at `/api/mcp` (§7.3). Off unless explicitly enabled. */
  MCP_ENABLED: z
    .enum(['true', 'false', '1', '0', ''])
    .default('false')
    .transform((value) => value === 'true' || value === '1'),

  /** Secret an MCP client has to present; separate from `API_KEY`. */
  MCP_API_KEY: z.string().trim().optional(),

  /** File holding that secret (Docker/Compose secrets) — instead of `MCP_API_KEY`. */
  MCP_API_KEY_FILE: z.string().trim().optional(),

  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export interface Config {
  port: number;
  databasePath: string;
  apiKey: string | undefined;
  corsOrigins: string[] | '*';
  nodeEnv: 'development' | 'test' | 'production';
  /** Present only when the MCP endpoint is enabled. */
  mcp: { apiKey: string } | undefined;
}

/**
 * Parse and validate configuration from an environment-like record.
 * Throws a descriptive error if any value is malformed.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid backend configuration:\n${issues}`);
  }

  const { CORS_ORIGINS } = parsed.data;
  const corsOrigins =
    CORS_ORIGINS.trim() === '*'
      ? '*'
      : CORS_ORIGINS.split(',')
          .map((origin) => origin.trim())
          .filter(Boolean);

  return {
    port: parsed.data.PORT,
    databasePath: parsed.data.DATABASE_PATH,
    apiKey: parsed.data.API_KEY,
    corsOrigins,
    nodeEnv: parsed.data.NODE_ENV,
    mcp: parsed.data.MCP_ENABLED
      ? { apiKey: loadMcpApiKey(parsed.data.MCP_API_KEY, parsed.data.MCP_API_KEY_FILE) }
      : undefined,
  };
}

/** Resolve the MCP secret from the variable or the secret file; refuse weak setups. */
function loadMcpApiKey(value: string | undefined, file: string | undefined): string {
  if (value && file) {
    throw new Error(
      'Invalid backend configuration:\n  - set MCP_API_KEY or MCP_API_KEY_FILE, not both',
    );
  }
  const key = file ? readFileSync(file, 'utf8').trim() : (value ?? '');
  if (key.length < MCP_API_KEY_MIN_LENGTH) {
    throw new Error(
      'Invalid backend configuration:\n' +
        `  - MCP_ENABLED needs MCP_API_KEY or MCP_API_KEY_FILE with at least ${MCP_API_KEY_MIN_LENGTH} characters`,
    );
  }
  return key;
}

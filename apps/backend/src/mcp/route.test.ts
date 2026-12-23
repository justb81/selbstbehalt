// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';

import { loadConfig } from '../config.js';
import { useTestApp } from '../test/setup.js';

const KEY = 'k'.repeat(32);
const ENV = { MCP_ENABLED: 'true', MCP_API_KEY: KEY };

const ctx = useTestApp();

const app = (env: NodeJS.ProcessEnv = ENV) => ctx.build(env);

async function connect(
  env: NodeJS.ProcessEnv = ENV,
  headers: Record<string, string> = { authorization: `Bearer ${KEY}` },
) {
  const built = app(env);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/api/mcp'), {
      requestInit: { headers },
      fetch: async (url, init) => built.request(url.toString(), init),
    }),
  );
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content as { type: string; text: string }[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tool payloads differ per tool
  let body: any;
  try {
    body = JSON.parse(first!.text);
  } catch {
    body = first!.text;
  }
  return { isError: result.isError === true, body };
}

describe('/api/mcp', () => {
  it('does not exist unless enabled', async () => {
    const res = await app({}).request('/api/mcp', { method: 'POST' });
    expect(res.status).toBe(404);
  });

  it.each([{}, { authorization: 'Bearer wrong' }, { 'x-api-key': 'wrong' }])(
    'rejects %j',
    async (headers) => {
      const res = await app().request('/api/mcp', { method: 'POST', headers });
      expect(res.status).toBe(401);
    },
  );

  it('does not accept the REST API key in place of the MCP key', async () => {
    const res = await app({ ...ENV, API_KEY: 'rest' }).request('/api/mcp', {
      method: 'POST',
      headers: { 'x-api-key': 'rest' },
    });
    expect(res.status).toBe(401);
  });

  it('accepts the key as X-API-Key', async () => {
    const client = await connect(ENV, { 'x-api-key': KEY });
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  });

  it('offers the REST surface without backup tools', async () => {
    const { tools } = await (await connect()).listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'list_persons',
        'create_invoice',
        'record_refund',
        'get_stats',
        'check_invoice',
      ]),
    );
    expect(names.filter((n) => /export|import|backup/.test(n))).toEqual([]);
    // A billing service comes into being with an invoice only.
    expect(names.filter((n) => n.includes('billing_service')).sort()).toEqual([
      'delete_billing_service',
      'get_billing_service',
      'list_billing_services',
      'merge_billing_services',
      'update_billing_service',
    ]);
    expect(tools.find((t) => t.name === 'delete_person')?.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === 'list_persons')?.annotations?.readOnlyHint).toBe(true);
  });

  it('writes and reads through the REST routes, also with an API key set', async () => {
    const client = await connect({ ...ENV, API_KEY: 'rest' });
    const person = (
      await call(client, 'create_person', { name: 'Erika', birth_date: '1980-05-01' })
    ).body;
    const contract = (
      await call(client, 'create_contract', {
        policyholder_id: person.id,
        insurer_name: 'PKV AG',
        contract_number: '1',
        type: 'vollversicherung',
        start_date: '2020-01-01',
      })
    ).body;
    const insured = await call(client, 'create_insured', {
      contract_id: contract.id,
      person_id: person.id,
      components: [
        {
          kind: 'kranken',
          self_retention: 500,
          premiums: [{ valid_from: '2020-01-01', monthly_premium: 400 }],
        },
      ],
    });
    expect(insured.isError).toBe(false);

    const care = await call(client, 'add_tariff_component', {
      insured_person_id: insured.body.id,
      kind: 'pflege',
      premiums: [{ valid_from: '2020-01-01', monthly_premium: 40 }],
    });
    expect(care.body.insured_person_id).toBe(insured.body.id);
    const raised = await call(client, 'set_contract_premiums', {
      id: contract.id,
      valid_from: '2026-01-01',
      premiums: [{ component_id: care.body.id, monthly_premium: 45 }],
    });
    expect(raised.body[0].components[1].premiums).toHaveLength(2);
    expect((await call(client, 'delete_tariff_component', { id: care.body.id })).isError).toBe(
      false,
    );

    const invoice = await call(client, 'create_invoice', {
      insured_person_id: insured.body.id,
      invoice_date: '2026-03-15',
      provider_name: 'Praxis',
      total_amount: 10.72,
      positions: [
        {
          goae_number: '1',
          goae_category: 'GOÄ',
          multiplier: 2.3,
          base_amount: 4.66,
          charged_amount: 10.72,
          treatment_date: '2026-03-14',
        },
      ],
    });
    expect(invoice.isError).toBe(false);

    const checked = await call(client, 'check_invoice', { invoice_id: invoice.body.id });
    expect(checked.body).toMatchObject({ valid: true, warnings: [], missing_fields: [] });

    const listed = await call(client, 'list_invoices', { review: 'neu' });
    expect(listed.body).toHaveLength(1);

    const asked = await call(client, 'set_clarification_status', {
      id: invoice.body.id,
      status: 'in_klärung',
    });
    expect(asked.body.status.clarification).toBe('in_klärung');
    const open = await call(client, 'list_invoices', { clarification: 'in_klärung' });
    expect(open.body).toHaveLength(1);

    expect((await call(client, 'delete_invoice', { id: invoice.body.id })).isError).toBe(false);
  });

  it('reports REST errors as tool errors', async () => {
    const result = await call(await connect(), 'get_person', {
      id: '11111111-1111-4111-8111-111111111111',
    });
    expect(result.isError).toBe(true);
    expect(result.body.error.status).toBe(404);
  });

  it('flags a factor above the limit, a wrong amount and missing fields', async () => {
    const { body } = await call(await connect(), 'check_invoice', {
      total_amount: 5,
      positions: [{ goae_number: '1', multiplier: 3.5, charged_amount: 99 }],
    });
    expect(body.valid).toBe(false);
    expect(body.positions[0].flags.join()).toContain('Regelhöchstsatz');
    expect(body.positions[0].flags.join()).toContain('passt nicht zur Ziffer');
    // Only the total: a wrong amount is a position flag, not a second warning.
    expect(body.warnings).toHaveLength(1);
    expect(body.missing_fields).toContain('provider_name');
  });

  it('asks for positions or an invoice', async () => {
    const result = await call(await connect(), 'check_invoice', {});
    expect(result.isError).toBe(true);
  });

  it('needs the matching parameter for a report', async () => {
    const client = await connect();
    expect((await call(client, 'get_stats', { report: 'year' })).isError).toBe(true);
    expect((await call(client, 'get_stats', { report: 'year', year: 2026 })).isError).toBe(false);
  });
});

describe('MCP configuration', () => {
  it('refuses to start without a strong key', () => {
    expect(() => loadConfig({ MCP_ENABLED: 'true' })).toThrow(/MCP_API_KEY/);
    expect(() => loadConfig({ MCP_ENABLED: 'true', MCP_API_KEY: 'short' })).toThrow(/32/);
  });
});

// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// The MCP tool surface: the REST API (§5.4) minus backup export/import, plus the
// invoice check. Every data tool is a thin call into the REST routes, so
// validation, edit locks and status derivation exist exactly once.

import type { McpServer } from '@modelcontextprotocol/server';
import {
  billingServiceMergeSchema,
  billingServiceUpdateSchema,
  clarificationStatusValues,
  contractCreateSchema,
  contractPremiumsSchema,
  contractUpdateSchema,
  insuredPersonCreateSchema,
  insuredPersonUpdateSchema,
  invoiceClarificationChangeSchema,
  invoiceCreatePayloadSchema,
  invoicePaymentChangeSchema,
  invoiceRefundPayloadSchema,
  invoiceReviewChangeSchema,
  invoiceRevertSchema,
  invoiceUpdatePayloadSchema,
  isoDate,
  paymentStatusValues,
  personCreateSchema,
  personUpdateSchema,
  providerCreateSchema,
  providerMergeSchema,
  providerUpdateSchema,
  reviewStatusValues,
  submissionInputSchema,
  submissionStatusValues,
  submissionUpdateSchema,
  tariffComponentCreateSchema,
  tariffComponentUpdateSchema,
  uuid,
} from '@selbstbehalt/shared';
import { z } from 'zod';

import { checkInvoice, checkInvoiceInputSchema } from './check-invoice.js';

/** An in-process request against the REST API. */
export type ApiRequest = (path: string, init?: RequestInit) => Promise<Response>;

type Args = Record<string, unknown>;

interface RestTool {
  name: string;
  description: string;
  input: z.ZodObject;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Path template; `{key}` is filled from the arguments and removed from them. */
  path: string;
}

const byId = z.object({ id: uuid });
const empty = z.object({});

/** The CRUD quintet of one REST resource; `create` is `null` where there is no POST. */
function crud(
  one: string,
  many: string,
  label: string,
  base: string,
  create: z.ZodObject | null,
  update: z.ZodObject,
  list: z.ZodObject = empty,
): RestTool[] {
  return [
    {
      name: `list_${many}`,
      description: `${label}: alle auflisten.`,
      input: list,
      method: 'GET',
      path: base,
    },
    {
      name: `get_${one}`,
      description: `${label}: Detail zu einer ID.`,
      input: byId,
      method: 'GET',
      path: `${base}/{id}`,
    },
    ...(create
      ? [
          {
            name: `create_${one}`,
            description: `${label}: neu anlegen.`,
            input: create,
            method: 'POST' as const,
            path: base,
          },
        ]
      : []),
    {
      name: `update_${one}`,
      description: `${label}: ändern (nur übergebene Felder).`,
      input: update.extend({ id: uuid }),
      method: 'PUT',
      path: `${base}/{id}`,
    },
    {
      name: `delete_${one}`,
      description: `${label}: unwiderruflich löschen, einschließlich abhängiger Daten.`,
      input: byId,
      method: 'DELETE',
      path: `${base}/{id}`,
    },
  ];
}

const [listInsured, getInsured, createInsured, updateInsured, deleteInsured] = crud(
  'insured',
  'insured',
  'Versicherte Person (BRE und Bausteine mit Tarif, Beiträgen, Selbstbehalt und Leistungen)',
  '/api/insured',
  insuredPersonCreateSchema,
  insuredPersonUpdateSchema,
  z.object({ contract_id: uuid.optional() }),
) as [RestTool, RestTool, RestTool, RestTool, RestTool];

const invoiceId = (
  name: string,
  description: string,
  method: RestTool['method'],
  suffix: string,
  body?: z.ZodObject,
): RestTool => ({
  name,
  description,
  method,
  input: body ? body.extend({ id: uuid }) : byId,
  path: `/api/invoices/{id}${suffix}`,
});

const REST_TOOLS: RestTool[] = [
  ...crud('person', 'persons', 'Person', '/api/persons', personCreateSchema, personUpdateSchema),
  ...crud(
    'contract',
    'contracts',
    'Versicherungsvertrag',
    '/api/contracts',
    contractCreateSchema,
    contractUpdateSchema,
    z.object({ policyholder_id: uuid.optional() }),
  ),
  listInsured,
  getInsured,
  // Creating is nested under the contract in REST.
  { ...createInsured, path: '/api/contracts/{contract_id}/insured' },
  updateInsured,
  deleteInsured,
  {
    name: 'add_tariff_component',
    description: 'Tarifbaustein einer versicherten Person hinzufügen.',
    method: 'POST',
    input: tariffComponentCreateSchema.extend({ insured_person_id: uuid }),
    path: '/api/insured/{insured_person_id}/components',
  },
  {
    name: 'update_tariff_component',
    description:
      'Tarifbaustein ändern (nur übergebene Felder). premiums und included_benefits werden als Ganzes ersetzt.',
    method: 'PUT',
    input: tariffComponentUpdateSchema.extend({ id: uuid }),
    path: '/api/tariff-components/{id}',
  },
  {
    name: 'delete_tariff_component',
    description: 'Tarifbaustein unwiderruflich löschen; der letzte einer Person bleibt.',
    method: 'DELETE',
    input: byId,
    path: '/api/tariff-components/{id}',
  },
  {
    name: 'set_contract_premiums',
    description:
      'Neue Monatsbeiträge ab einem Tag für Bausteine eines Vertrags eintragen; frühere Beiträge bleiben als Verlauf.',
    method: 'PUT',
    input: contractPremiumsSchema.extend({ id: uuid }),
    path: '/api/contracts/{id}/premiums',
  },
  ...crud(
    'provider',
    'providers',
    'Praxis (Rechnungssteller mit Kontakt und gelernten Schreibweisen)',
    '/api/providers',
    providerCreateSchema,
    providerUpdateSchema,
  ),
  {
    name: 'merge_providers',
    description:
      'Zwei Praxen zusammenlegen: Rechnungen, Schreibweisen und Kontakt von source_id gehen auf id über, source_id wird gelöscht.',
    method: 'POST',
    input: providerMergeSchema.extend({ id: uuid }),
    path: '/api/providers/{id}/merge',
  },
  ...crud(
    'billing_service',
    'billing_services',
    'Abrechnungsstelle (Zahlungsempfänger einer Rechnung, wenn nicht die Praxis selbst; entsteht mit payee_name)',
    '/api/billing-services',
    null,
    billingServiceUpdateSchema,
  ),
  {
    name: 'merge_billing_services',
    description:
      'Zwei Abrechnungsstellen zusammenlegen: Rechnungen und Kontakt von source_id gehen auf id über, source_id wird gelöscht.',
    method: 'POST',
    input: billingServiceMergeSchema.extend({ id: uuid }),
    path: '/api/billing-services/{id}/merge',
  },
  ...crud(
    'invoice',
    'invoices',
    'Rechnung mit Positionen',
    '/api/invoices',
    invoiceCreatePayloadSchema,
    invoiceUpdatePayloadSchema,
    z.object({
      insured_person_id: uuid.optional(),
      review: z.enum(reviewStatusValues).optional(),
      clarification: z.enum(clarificationStatusValues).optional(),
      payment: z.enum(paymentStatusValues).optional(),
      submission: z.enum(submissionStatusValues).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      q: z.string().min(1).optional(),
      include: z.enum(['positions']).optional(),
    }),
  ),
  invoiceId('get_invoice_events', 'Status-Verlauf einer Rechnung.', 'GET', '/events'),
  invoiceId(
    'set_review_status',
    'Prüf-Status setzen (neu oder geprüft).',
    'POST',
    '/review',
    invoiceReviewChangeSchema,
  ),
  invoiceId(
    'set_clarification_status',
    'Rückfrage bei der Praxis festhalten (in_klärung), ihre Antwort (geklärt, strittig) oder die Rücknahme (keine_rückfrage). Verschickt nichts.',
    'POST',
    '/clarification',
    invoiceClarificationChangeSchema,
  ),
  invoiceId(
    'set_payment_status',
    'Zahlungs-Status setzen (offen oder bezahlt).',
    'POST',
    '/payment',
    invoicePaymentChangeSchema,
  ),
  invoiceId(
    'submit_invoice',
    'Einreichung beim Versicherer erfassen.',
    'POST',
    '/submit',
    submissionInputSchema,
  ),
  invoiceId('get_submission', 'Aktuelle Einreichung lesen.', 'GET', '/submission'),
  invoiceId(
    'update_submission',
    'Einreichung korrigieren.',
    'PUT',
    '/submission',
    submissionUpdateSchema,
  ),
  invoiceId(
    'record_refund',
    'Erstattung je Position erfassen oder korrigieren.',
    'PUT',
    '/refund',
    invoiceRefundPayloadSchema,
  ),
  invoiceId(
    'revert_submission',
    'Einreichungs-Status einen Schritt zurücknehmen; verwirft die dort erfassten Daten.',
    'POST',
    '/submission/revert',
    invoiceRevertSchema,
  ),
];

const statsSchema = z.object({
  report: z.enum(['year', 'bre', 'positions', 'reductions', 'validations']),
  year: z.number().int().optional().describe('Pflicht für report=year'),
  insured_person_id: uuid.optional().describe('Pflicht für report=bre und report=positions'),
  group_by: z
    .enum(['tariff', 'provider_name', 'provider_type', 'goae_number'])
    .optional()
    .describe('Pflicht für report=reductions'),
});

function statsPath({ report, year, insured_person_id, group_by }: z.infer<typeof statsSchema>) {
  const required = (value: unknown, name: string) => {
    if (value === undefined) throw new Error(`report=${report} braucht ${name}`);
    return encodeURIComponent(String(value));
  };
  switch (report) {
    case 'year':
      return `/api/stats/year/${required(year, 'year')}`;
    case 'bre':
    case 'positions':
      return `/api/stats/${report}/${required(insured_person_id, 'insured_person_id')}`;
    case 'reductions':
      return `/api/stats/reductions?group_by=${required(group_by, 'group_by')}`;
    case 'validations':
      return '/api/stats/validations';
  }
}

function textResult(value: unknown, isError = false) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError };
}

/** Turn a REST response into a tool result; HTTP errors become tool errors. */
async function toResult(response: Response) {
  const text = await response.text();
  const body: unknown = text ? JSON.parse(text) : { ok: true };
  return textResult(body, !response.ok);
}

/** Split the flat tool arguments into path, query string and JSON body. */
function buildRequest(tool: RestTool, args: Args): [string, RequestInit] {
  const rest = { ...args };
  let path = tool.path.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = encodeURIComponent(String(rest[key]));
    delete rest[key];
    return value;
  });

  if (tool.method === 'GET') {
    const query = new URLSearchParams(
      Object.entries(rest).map(([key, value]) => [key, String(value)]),
    ).toString();
    if (query) path += `?${query}`;
  }

  const hasBody = tool.method === 'POST' || tool.method === 'PUT';
  return [
    path,
    {
      method: tool.method,
      ...(hasBody && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(rest),
      }),
    },
  ];
}

export function registerTools(server: McpServer, request: ApiRequest): void {
  for (const tool of REST_TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          readOnlyHint: tool.method === 'GET',
          destructiveHint:
            tool.method === 'DELETE' || tool.method === 'PUT' || tool.name === 'revert_submission',
          openWorldHint: false,
        },
      },
      async (args) => toResult(await request(...buildRequest(tool, args as Args))),
    );
  }

  server.registerTool(
    'get_stats',
    {
      description:
        'Auswertungen: year (Jahr), bre (BRE-Verlauf), positions (Roll-up je Leistungsjahr), reductions (Kürzungen), validations (Beanstandungen).',
      inputSchema: statsSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => toResult(await request(statsPath(args))),
  );

  server.registerTool(
    'check_invoice',
    {
      description:
        'Prüft Rechnungspositionen gegen GOÄ/GOZ/GOT (§5-Faktor, Ausschlüsse, Höchstwerte, Häufigkeit, Alter, Dauer) sowie Beträge, Summe und Pflichtfelder. Entweder invoice_id (gespeicherte Rechnung) oder positions übergeben. Schreibt nichts.',
      inputSchema: checkInvoiceInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        return textResult(await checkInvoice(args, request));
      } catch (error) {
        return textResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );
}

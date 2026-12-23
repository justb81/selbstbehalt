// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
//
// Typed resource methods over the fetch wrapper. One function per REST endpoint
// in docs/architecture.md §5.4, each parsing its response through the shared Zod
// schemas so callers get validated, fully-typed data.

import {
  billingServiceSchema,
  breHistorySchema,
  contractSchema,
  healthBodySchema,
  insuredPersonSchema,
  invoiceSchema,
  invoiceStatusEventSchema,
  invoiceWithPositionsSchema,
  personSchema,
  providerSchema,
  submissionSchema,
  tariffComponentSchema,
  yearStatsSchema,
  type BillingServiceUpdate,
  type ContractCreate,
  type ContractPremiums,
  type ContractUpdate,
  type InsuredPersonCreate,
  type InsuredPersonUpdate,
  type InvoiceCreatePayload,
  type InvoiceClarificationChange,
  type InvoicePaymentChange,
  type InvoiceRefundPayload,
  type InvoiceReviewChange,
  type InvoiceRevert,
  type InvoiceUpdatePayload,
  type PersonCreate,
  type PersonUpdate,
  type ProviderCreate,
  type ProviderUpdate,
  type SubmissionInput,
  type SubmissionUpdate,
  type TariffComponentCreate,
  type TariffComponentUpdate,
} from '@selbstbehalt/shared';
import { z } from 'zod';

import type { ApiRequester, QueryValue } from './client.js';

/** Create payload for the nested endpoint — the contract comes from the path. */
export type InsuredPersonCreateBody = Omit<InsuredPersonCreate, 'contract_id'>;

const contractListSchema = z.array(contractSchema);
const insuredPersonListSchema = z.array(insuredPersonSchema);
const invoiceListSchema = z.array(invoiceSchema);
const invoiceWithPositionsListSchema = z.array(invoiceWithPositionsSchema);
const personListSchema = z.array(personSchema);

const id = (value: string): string => encodeURIComponent(value);

/** Build the resource-method namespaces bound to a requester. */
export function createResources(request: ApiRequester) {
  const health = () => request('/api/health', { schema: healthBodySchema });

  const persons = {
    list: () => request('/api/persons', { schema: personListSchema }),
    get: (personId: string) => request(`/api/persons/${id(personId)}`, { schema: personSchema }),
    create: (data: PersonCreate) =>
      request('/api/persons', { method: 'POST', body: data, schema: personSchema }),
    update: (personId: string, data: PersonUpdate) =>
      request(`/api/persons/${id(personId)}`, { method: 'PUT', body: data, schema: personSchema }),
    remove: (personId: string) => request(`/api/persons/${id(personId)}`, { method: 'DELETE' }),
  };

  const contracts = {
    list: () => request('/api/contracts', { schema: contractListSchema }),
    get: (contractId: string) =>
      request(`/api/contracts/${id(contractId)}`, { schema: contractSchema }),
    create: (data: ContractCreate) =>
      request('/api/contracts', { method: 'POST', body: data, schema: contractSchema }),
    update: (contractId: string, data: ContractUpdate) =>
      request(`/api/contracts/${id(contractId)}`, {
        method: 'PUT',
        body: data,
        schema: contractSchema,
      }),
    remove: (contractId: string) =>
      request(`/api/contracts/${id(contractId)}`, { method: 'DELETE' }),
    /** New premiums from one day on; returns the insured persons of the contract. */
    setPremiums: (contractId: string, data: ContractPremiums) =>
      request(`/api/contracts/${id(contractId)}/premiums`, {
        method: 'PUT',
        body: data,
        schema: insuredPersonListSchema,
      }),
  };

  const insured = {
    /** Every versicherte Person across all contracts in one request (#463). */
    listAll: (filters?: { contract_id?: string }) =>
      request('/api/insured', { query: filters, schema: insuredPersonListSchema }),
    list: (contractId: string) =>
      request(`/api/contracts/${id(contractId)}/insured`, { schema: insuredPersonListSchema }),
    create: (contractId: string, data: InsuredPersonCreateBody) =>
      request(`/api/contracts/${id(contractId)}/insured`, {
        method: 'POST',
        body: data,
        schema: insuredPersonSchema,
      }),
    get: (insuredId: string) =>
      request(`/api/insured/${id(insuredId)}`, { schema: insuredPersonSchema }),
    update: (insuredId: string, data: InsuredPersonUpdate) =>
      request(`/api/insured/${id(insuredId)}`, {
        method: 'PUT',
        body: data,
        schema: insuredPersonSchema,
      }),
    remove: (insuredId: string) => request(`/api/insured/${id(insuredId)}`, { method: 'DELETE' }),
  };

  /** Tarifbausteine. They are read with their insured person. */
  const tariffComponents = {
    create: (insuredId: string, data: TariffComponentCreate) =>
      request(`/api/insured/${id(insuredId)}/components`, {
        method: 'POST',
        body: data,
        schema: tariffComponentSchema,
      }),
    update: (componentId: string, data: TariffComponentUpdate) =>
      request(`/api/tariff-components/${id(componentId)}`, {
        method: 'PUT',
        body: data,
        schema: tariffComponentSchema,
      }),
    remove: (componentId: string) =>
      request(`/api/tariff-components/${id(componentId)}`, { method: 'DELETE' }),
  };

  const providers = {
    /** Every practice with its spellings and invoice count. */
    list: () => request('/api/providers', { schema: z.array(providerSchema) }),
    get: (providerId: string) =>
      request(`/api/providers/${id(providerId)}`, { schema: providerSchema }),
    create: (data: ProviderCreate) =>
      request('/api/providers', { method: 'POST', body: data, schema: providerSchema }),
    update: (providerId: string, data: ProviderUpdate) =>
      request(`/api/providers/${id(providerId)}`, {
        method: 'PUT',
        body: data,
        schema: providerSchema,
      }),
    /** Hands the invoices of `sourceId` over to `providerId` and deletes it. */
    merge: (providerId: string, sourceId: string) =>
      request(`/api/providers/${id(providerId)}/merge`, {
        method: 'POST',
        body: { source_id: sourceId },
        schema: providerSchema,
      }),
    remove: (providerId: string) =>
      request(`/api/providers/${id(providerId)}`, { method: 'DELETE' }),
  };

  const billingServices = {
    /** Every billing service with its invoice count. */
    list: () => request('/api/billing-services', { schema: z.array(billingServiceSchema) }),
    get: (serviceId: string) =>
      request(`/api/billing-services/${id(serviceId)}`, { schema: billingServiceSchema }),
    update: (serviceId: string, data: BillingServiceUpdate) =>
      request(`/api/billing-services/${id(serviceId)}`, {
        method: 'PUT',
        body: data,
        schema: billingServiceSchema,
      }),
    /** Hands the invoices of `sourceId` over to `serviceId` and deletes it. */
    merge: (serviceId: string, sourceId: string) =>
      request(`/api/billing-services/${id(serviceId)}/merge`, {
        method: 'POST',
        body: { source_id: sourceId },
        schema: billingServiceSchema,
      }),
    remove: (serviceId: string) =>
      request(`/api/billing-services/${id(serviceId)}`, { method: 'DELETE' }),
  };

  const invoices = {
    list: (filters?: Record<string, QueryValue>) =>
      request('/api/invoices', { query: filters, schema: invoiceListSchema }),
    /**
     * The same list, but with every invoice's line items — one request instead of
     * a `get` per invoice (#463). Needed wherever positions drive the maths: the
     * Günstigerprüfung and `aggregatePriorClaims`.
     */
    listWithPositions: (filters?: Record<string, QueryValue>) =>
      request('/api/invoices', {
        query: { ...filters, include: 'positions' },
        schema: invoiceWithPositionsListSchema,
      }),
    get: (invoiceId: string) =>
      request(`/api/invoices/${id(invoiceId)}`, { schema: invoiceWithPositionsSchema }),
    create: (data: InvoiceCreatePayload) =>
      request('/api/invoices', { method: 'POST', body: data, schema: invoiceWithPositionsSchema }),
    update: (invoiceId: string, data: InvoiceUpdatePayload) =>
      request(`/api/invoices/${id(invoiceId)}`, {
        method: 'PUT',
        body: data,
        schema: invoiceWithPositionsSchema,
      }),
    remove: (invoiceId: string) => request(`/api/invoices/${id(invoiceId)}`, { method: 'DELETE' }),
    changeReview: (invoiceId: string, data: InvoiceReviewChange) =>
      request(`/api/invoices/${id(invoiceId)}/review`, {
        method: 'POST',
        body: data,
        schema: invoiceSchema,
      }),
    changeClarification: (invoiceId: string, data: InvoiceClarificationChange) =>
      request(`/api/invoices/${id(invoiceId)}/clarification`, {
        method: 'POST',
        body: data,
        schema: invoiceSchema,
      }),
    changePayment: (invoiceId: string, data: InvoicePaymentChange) =>
      request(`/api/invoices/${id(invoiceId)}/payment`, {
        method: 'POST',
        body: data,
        schema: invoiceSchema,
      }),
    submit: (invoiceId: string, data: SubmissionInput) =>
      request(`/api/invoices/${id(invoiceId)}/submit`, {
        method: 'POST',
        body: data,
        schema: submissionSchema,
      }),
    getSubmission: (invoiceId: string) =>
      request(`/api/invoices/${id(invoiceId)}/submission`, { schema: submissionSchema }),
    updateSubmission: (invoiceId: string, data: SubmissionUpdate) =>
      request(`/api/invoices/${id(invoiceId)}/submission`, {
        method: 'PUT',
        body: data,
        schema: submissionSchema,
      }),
    refund: (invoiceId: string, data: InvoiceRefundPayload) =>
      request(`/api/invoices/${id(invoiceId)}/refund`, {
        method: 'PUT',
        body: data,
        schema: invoiceWithPositionsSchema,
      }),
    revertSubmission: (invoiceId: string, data: InvoiceRevert) =>
      request(`/api/invoices/${id(invoiceId)}/submission/revert`, {
        method: 'POST',
        body: data,
        schema: invoiceWithPositionsSchema,
      }),
    events: (invoiceId: string) =>
      request(`/api/invoices/${id(invoiceId)}/events`, {
        schema: z.array(invoiceStatusEventSchema),
      }),
  };

  const stats = {
    year: (year: number) =>
      request(`/api/stats/year/${encodeURIComponent(year)}`, { schema: yearStatsSchema }),
    bre: (insuredPersonId: string) =>
      request(`/api/stats/bre/${id(insuredPersonId)}`, { schema: breHistorySchema }),
  };

  return {
    health,
    persons,
    contracts,
    insured,
    tariffComponents,
    providers,
    billingServices,
    invoices,
    stats,
  };
}

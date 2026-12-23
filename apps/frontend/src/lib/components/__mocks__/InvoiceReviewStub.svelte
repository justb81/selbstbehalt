<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Test double for @selbstbehalt/medic-invoice-check's <InvoiceReview>, used by
  InvoiceForm.test.ts. InvoiceForm is a thin wrapper; its own behaviour (person
  selection, Notizen, reimbursement, save-payload assembly) is what those tests
  exercise. This stub stands in for the review component so the wrapper can be
  tested in isolation: it declares the same bind:-prop contract, renders the
  Rechnungskopf fields the wrapper's tests type into, and „Scannen" hands over the
  typed text as a scan result. It goes straight to the form, which is what those tests
  are about. The full review behaviour is covered by InvoiceReview.test.ts in the package
  itself.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ProviderType } from '@selbstbehalt/shared';
  import type { ReviewPositionRow, ScanResult } from '@selbstbehalt/medic-invoice-check';

  // Only the bindable props are declared — the wrapper's non-bound props (mode,
  // disabled, reparseOcrRaw, sharedFile) are simply ignored by this stub.
  let {
    invoiceDate = $bindable(''),
    paymentDueDate = $bindable(''),
    invoiceNumber = $bindable(''),
    providerName = $bindable(''),
    providerType = $bindable<ProviderType>('arzt'),
    totalAmount = $bindable(0),
    positions = $bindable<ReviewPositionRow[]>([]),
    scanResult = $bindable<ScanResult | null>(null),
    beforeHeader = undefined,
    providerHint = undefined,
    footer = undefined,
  }: {
    invoiceDate?: string;
    paymentDueDate?: string;
    invoiceNumber?: string;
    providerName?: string;
    providerType?: ProviderType;
    totalAmount?: number;
    positions?: ReviewPositionRow[];
    scanResult?: ScanResult | null;
    beforeHeader?: Snippet;
    providerHint?: Snippet<[editing: boolean]>;
    footer?: Snippet;
  } = $props();

  let ocrText = $state('');
  let providerInput = $state<HTMLInputElement | null>(null);

  /** The first line passes for the name of the practice. */
  function scan() {
    const readName = ocrText.split('\n')[0] || null;
    if (readName) providerName = readName;
    scanResult = { ocrText, parsed: { providerName: readName } } as ScanResult;
  }

  export async function editProvider(): Promise<void> {
    providerInput?.focus();
  }
</script>

<div data-testid="invoice-review-stub" data-provider-type={providerType}>
  <label>
    Scan-Text
    <textarea bind:value={ocrText}></textarea>
  </label>
  <button type="button" onclick={scan}>Scannen</button>
  {@render beforeHeader?.()}
  <label>
    Praxis
    <input type="text" bind:this={providerInput} bind:value={providerName} />
  </label>
  {@render providerHint?.(true)}
  <label>
    Rechnungsbetrag (€)
    <input type="number" bind:value={totalAmount} />
  </label>
  <label>
    Rechnungsdatum
    <input type="date" bind:value={invoiceDate} />
  </label>
  <label>
    Zahlungsziel
    <input type="date" bind:value={paymentDueDate} />
  </label>
  <span data-testid="stub-positions-count">{positions.length}</span>
  <span data-testid="stub-invoice-date">{invoiceDate}</span>
  <span data-testid="stub-invoice-number">{invoiceNumber}</span>
  <span data-testid="stub-scanned">{scanResult ? 'yes' : 'no'}</span>
  {@render footer?.()}
</div>

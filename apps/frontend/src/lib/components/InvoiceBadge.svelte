<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Status badge for a single lifecycle-track value (docs/architecture.md §5.2, issue #22/#142).

  Besides the real event values it renders one **display-only** value,
  `nicht_erstattungsfaehig`: an invoice the tariff reimburses nothing for is shown as
  "Einreichen entfällt" rather than as a pending submission. It is derived at render
  time from the amounts (`isNonReimbursable`) and is never persisted — there is no such
  `invoice_status_events` value and no such submission state.
-->
<script module lang="ts">
  import { INVOICE_STATUS_LABELS, type InvoiceStatusEventValue } from '@selbstbehalt/shared';

  /** A real event value, or the derived display-only "nothing to submit" state. */
  export type InvoiceBadgeStatus = InvoiceStatusEventValue | 'nicht_erstattungsfaehig';

  export const INVOICE_BADGE_LABELS: Record<InvoiceBadgeStatus, string> = {
    ...INVOICE_STATUS_LABELS,
    nicht_erstattungsfaehig: 'Nicht erstattungsfähig',
  };
</script>

<script lang="ts">
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { cn } from '@selbstbehalt/ui/utils';
  import { badgeTintClass } from '#lib/utils/variant-classes.js';

  let { status }: { status: InvoiceBadgeStatus } = $props();

  type BadgeConfig = {
    variant: 'secondary' | 'outline' | 'destructive';
    class?: string;
  };

  const VARIANTS: Record<InvoiceBadgeStatus, BadgeConfig> = {
    neu: { variant: 'secondary' },
    geprüft: {
      variant: 'outline',
      class: badgeTintClass.blue,
    },
    keine_rückfrage: { variant: 'secondary' },
    in_klärung: {
      variant: 'outline',
      class: badgeTintClass.amber,
    },
    geklärt: {
      variant: 'outline',
      class: badgeTintClass.green,
    },
    strittig: { variant: 'destructive' },
    offen: { variant: 'secondary' },
    bezahlt: {
      variant: 'outline',
      class: badgeTintClass.green,
    },
    nicht_eingereicht: { variant: 'secondary' },
    eingereicht: {
      variant: 'outline',
      class: badgeTintClass.amber,
    },
    erstattet: {
      variant: 'outline',
      class: badgeTintClass.green,
    },
    nicht_erstattungsfaehig: { variant: 'outline' },
  };

  const config = $derived(VARIANTS[status]);
</script>

<Badge variant={config.variant} class={cn(config.class)}>
  {INVOICE_BADGE_LABELS[status]}
</Badge>

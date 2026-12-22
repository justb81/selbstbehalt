<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  Badge for one status event in the history of an invoice (docs/architecture.md §5.2).
-->
<script lang="ts">
  import { INVOICE_STATUS_LABELS, type InvoiceStatusEventValue } from '@selbstbehalt/shared';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { cn } from '@selbstbehalt/ui/utils';
  import { badgeTintClass } from '#lib/utils/variant-classes.js';

  let { status }: { status: InvoiceStatusEventValue } = $props();

  type BadgeConfig = {
    variant: 'secondary' | 'outline' | 'destructive';
    class?: string;
  };

  const VARIANTS: Record<InvoiceStatusEventValue, BadgeConfig> = {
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
  };

  const config = $derived(VARIANTS[status]);
</script>

<Badge variant={config.variant} class={cn(config.class)}>
  {INVOICE_STATUS_LABELS[status]}
</Badge>

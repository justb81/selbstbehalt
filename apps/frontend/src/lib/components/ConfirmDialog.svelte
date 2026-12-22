<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  ConfirmDialog — the confirmation step in front of a destructive action: title,
  description, an optional error from the last attempt, "Abbrechen" and the
  confirm button. The dialog does not close itself on confirm; the caller sets
  `open` once its action has succeeded. Closing it clears `error`.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Alert, AlertDescription } from '@selbstbehalt/ui/alert';
  import type { ButtonVariant } from '@selbstbehalt/ui/button';
  import {
    AlertDialogRoot,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogFooter,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogAction,
    AlertDialogCancel,
  } from '#lib/components/ui/alert-dialog/index.js';

  let {
    open = $bindable(false),
    error = $bindable(null),
    title,
    description,
    confirmLabel = 'Ja, löschen',
    busyLabel = 'Wird gelöscht …',
    busy = false,
    cancelDisabled = false,
    variant = 'destructive',
    onConfirm,
    onOpenChange = undefined,
  }: {
    open?: boolean;
    /** Why the last confirmation failed; shown inside the dialog. */
    error?: string | null;
    title: string;
    description: string | Snippet;
    confirmLabel?: string;
    busyLabel?: string;
    /** Disables the confirm button and shows `busyLabel`. */
    busy?: boolean;
    cancelDisabled?: boolean;
    variant?: ButtonVariant;
    onConfirm: () => unknown;
    /** Called when the dialog itself opens or closes (cancel, Escape). */
    onOpenChange?: (open: boolean) => void;
  } = $props();
</script>

<AlertDialogRoot
  bind:open
  onOpenChange={(next: boolean) => {
    if (!next) error = null;
    onOpenChange?.(next);
  }}
>
  <AlertDialogContent>
    <AlertDialogHeader>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>
        {#if typeof description === 'string'}
          {description}
        {:else}
          {@render description()}
        {/if}
      </AlertDialogDescription>
    </AlertDialogHeader>
    {#if error}
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    {/if}
    <AlertDialogFooter>
      <AlertDialogCancel disabled={cancelDisabled}>Abbrechen</AlertDialogCancel>
      <AlertDialogAction {variant} onclick={() => void onConfirm()} disabled={busy}>
        {busy ? busyLabel : confirmLabel}
      </AlertDialogAction>
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialogRoot>

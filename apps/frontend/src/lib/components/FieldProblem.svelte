<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  What is wrong with a field, right below it: at the end of a form it would be out of sight
  on a phone. The field itself gets its attributes from `fieldProps`.
-->
<script lang="ts">
  import { problemBelow, type FormProblem } from '#lib/utils/form-problem.js';

  let {
    form,
    fields,
    problem,
  }: {
    /** The same as for `fieldProps`. */
    form: string;
    /** The fields that stand above, usually one. */
    fields: string[];
    problem: FormProblem | null;
  } = $props();

  const shown = $derived(problemBelow(form, fields, problem));
</script>

{#if shown}
  <p id={shown.id} class="text-sm text-destructive">{shown.message}</p>
{/if}

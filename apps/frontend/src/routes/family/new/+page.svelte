<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
<!--
  „Person aufnehmen" (docs/architecture.md §5.2). `person` names someone of the family who
  gets another cover, `contract` the contract it is about (`new` for one still to be entered).

  The steps are entries of the history without an address of their own: back leads to the
  previous one, and a reload starts again at the first, because the answers are gone.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { toast } from 'svelte-sonner';
  import AddPersonFlow from '#lib/components/AddPersonFlow.svelte';
  import { getFamily } from '#lib/stores/family.svelte.js';
  import { NEW } from '#lib/utils/add-person.js';
  import { readParam } from '#lib/utils/url-state.js';

  const family = getFamily();
  const personId = $derived(
    readParam(
      page.url,
      'person',
      family.members.map(({ id }) => id),
    ),
  );
  const contractId = $derived(
    readParam(page.url, 'contract', [NEW, ...(family.contracts ?? []).map(({ id }) => id)]),
  );
  const cancelHref = $derived(
    personId
      ? resolve('/family/persons/[id]', { id: personId })
      : contractId && contractId !== NEW
        ? resolve('/family/contracts/[id]', { id: contractId })
        : resolve('/family'),
  );

  /** Keeps the last step on screen while its entries are taken off the history. */
  let leavingAt = $state<number | null>(null);
  const step = $derived(leavingAt ?? page.state.step ?? 0);

  const openStep = (next: number) =>
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the same address
    goto(page.url.href, { state: { step: next }, shallow: true });

  /** Back must not lead into the finished steps again. */
  async function leave(href: string) {
    leavingAt = step;
    if (step > 0) {
      await new Promise((done) => {
        window.addEventListener('popstate', done, { once: true });
        history.go(-step);
      });
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the callers
    await goto(href, { replaceState: true });
  }

  const personHref = (id: string) => resolve('/family/persons/[id]', { id });
</script>

<svelte:head><title>Person aufnehmen · selbstbehalt</title></svelte:head>

{#key page.url.search}
  <AddPersonFlow
    {family}
    {personId}
    {contractId}
    {step}
    {cancelHref}
    onStep={(next) => void openStep(next)}
    onBack={() => history.back()}
    onSaved={(id, shortName) => {
      toast.success(`${shortName} aufgenommen.`);
      void leave(personHref(id));
    }}
    onQueued={(message, id) => {
      toast(message);
      void leave(id ? personHref(id) : resolve('/family'));
    }}
  />
{/key}

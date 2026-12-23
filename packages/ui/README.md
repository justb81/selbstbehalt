<!-- SPDX-FileCopyrightText: 2026 Bastian Rang and contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# @selbstbehalt/ui

The [shadcn-svelte](https://shadcn-svelte.com/) primitives used by more than one
workspace package — `apps/frontend`, `apps/goae-waechter` and
`@selbstbehalt/medic-invoice-check` — plus the `cn()` class helper. One vendored
copy instead of three that drift apart (issue #438).

## Usage

Each component folder is a subpath export, the helper lives under `./utils`:

```ts
import { Button } from '@selbstbehalt/ui/button';
import * as Card from '@selbstbehalt/ui/card';
import { cn } from '@selbstbehalt/ui/utils';
```

Tailwind has to see the package's classes: every consuming app lists
`@source '../../../packages/ui/src';` in its `app.css`. It also imports
`packages/ui/src/variants.css`, which defines the state variants the components are
written with (`data-open:`, `data-closed:`, `data-checked:`, `data-unchecked:`).

Components only _one_ app uses stay in that app's own `src/lib/components/ui/`
(today: `apps/frontend`). Move a folder here the moment a second package needs it.
When the CLI adds one there, it writes `@selbstbehalt/ui/utils.js` imports — change
them to the package export `@selbstbehalt/ui/utils` — and tends to add unused
dependencies (`@internationalized/date`) to the app's `package.json`.

`Checkbox` and `Switch` render as `<button role="checkbox">` / `role="switch"`, which
a `<label for>` does not give an accessible name: pass `aria-labelledby` pointing at
the `Label`, else axe reports `aria-toggle-field-name`.

## Test stubs

`@selbstbehalt/ui/test/jsdom-stubs` fills the browser APIs these primitives call
and JSDOM lacks. The Vitest setup files of the consuming packages import it.

## Adding or updating a component

Run the shadcn-svelte CLI in this directory; `components.json` points it at
`src/lib/components/ui/`:

```sh
cd packages/ui && pnpm dlx shadcn-svelte@latest add <component>
```

Afterwards rewrite the generated `$lib/…` imports to relative paths
(`$lib/utils.js` → `../../../utils.js`, `$lib/components/ui/button/index.js` →
`../button/index.js`). The files are compiled inside the consuming app, where
`$lib` is _that app's_ lib — the alias exists in `tsconfig.json` only so the CLI
can place files.

The components stay under shadcn-svelte's upstream licence and carry no SPDX
header of ours ([License headers](../../CONTRIBUTING.md#license-headers)).

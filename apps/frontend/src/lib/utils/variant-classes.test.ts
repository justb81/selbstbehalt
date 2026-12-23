// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';

import { badgeTintClass } from './variant-classes';

describe('badgeTintClass', () => {
  it.each(['blue', 'green', 'amber'] as const)('tints %s in light and dark mode', (tint) => {
    const classes = badgeTintClass[tint].split(' ');
    expect(classes).toContain(`bg-${tint}-50`);
    expect(classes).toContain(`dark:bg-${tint}-950`);
  });
});

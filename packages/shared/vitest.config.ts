// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { defineConfig, mergeConfig } from 'vitest/config';

import { nodeBase } from '../../vitest.shared.ts';

export default mergeConfig(
  nodeBase,
  defineConfig({ test: { coverage: { exclude: ['src/index.ts', 'src/testing/**'] } } }),
);

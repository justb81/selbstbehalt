// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
// Registers @testing-library/jest-dom matchers (e.g. toBeInTheDocument) with Vitest.
import '@testing-library/jest-dom/vitest';
import { stubPointerCaptureAndScroll } from '@selbstbehalt/ui/test/jsdom-stubs';

stubPointerCaptureAndScroll();

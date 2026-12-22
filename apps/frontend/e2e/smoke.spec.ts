// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from '@playwright/test';

test('the start page renders and the primary navigation works', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('link', { name: 'selbstbehalt' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Heute zu tun' })).toBeVisible();

  await page.getByRole('link', { name: 'Rechnungen' }).first().click();
  await expect(page).toHaveURL(/\/invoices$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Rechnungen' })).toBeVisible();
});

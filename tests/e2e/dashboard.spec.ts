import { expect, test } from '@playwright/test';

// PC: an HOD opens the team dashboard (eight panels), opens a person's ranked list and starts a review.
test('HOD sees the eight dashboard panels, a person list and can start a review', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('hodmaint');
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Team dashboard' }).first().click();

  await expect(page.getByRole('heading', { name: 'Team dashboard' })).toBeVisible();
  for (const title of [
    'Headline', 'Load and lateness by person', 'Commitment kept by person', 'Opened vs closed, last 12 weeks',
    'Team overdue %, last 12 weeks', 'Open and overdue by category', 'Waiting on whom', '10 oldest overdue tasks',
  ]) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  await expect(page.getByText('Open tasks', { exact: true })).toBeVisible();
  await expect(page.getByText('vs last week').first()).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(5); // load, kept, opened/closed, overdue %, category (nothing waiting)
  await expect(page.getByRole('heading', { name: 'Waiting on whom' })).toBeVisible();
  await expect(page.getByText('Nothing is waiting.')).toBeVisible();

  await page.getByRole('button', { name: 'S. Pal' }).click();
  const list = page.getByRole('region', { name: 'Ranked list for S. Pal' });
  await expect(list.getByText('RCA – L2 main cylinder seal leak')).toBeVisible();
  await expect(list.getByText('Collect failed seal for inspection')).toBeVisible();
  await expect(list.getByRole('columnheader', { name: 'Last committed action' })).toBeVisible();

  await page.getByRole('button', { name: 'Start review' }).click();
  await expect(page).toHaveURL(/\/review/);
});

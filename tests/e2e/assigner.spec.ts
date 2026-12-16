import { expect, test } from '@playwright/test';

// PC width: the assigner creates a task, finds it under Assigned by me, and changes its target.
test('assigner creates a task and changes its target date', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'New task' }).first().click();

  await page.getByLabel('Title').fill('Cooling tower fan balancing');
  await page.getByLabel('Category').selectOption({ label: 'Improvement' });
  await page.getByLabel('Area / Equipment').selectOption({ label: 'Line 1' });
  await page.getByLabel('Owner', { exact: true }).selectOption({ label: 'S. Pal' });
  await page.getByLabel('Source').selectOption({ label: 'Review meeting' });
  await page.getByLabel('Priority').selectOption('P2');
  const target = page.getByLabel(/Target date/);
  await target.fill((await target.getAttribute('max'))!);
  await page.getByLabel('Done means').fill('Vibration readings within limits and report shared');
  await page.getByRole('button', { name: 'Assign task' }).click();

  await expect(page).toHaveURL(/\/assigned$/);
  await expect(page.getByRole('status').first()).toContainText('created');
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('balancing');
  await page.getByRole('link', { name: 'Cooling tower fan balancing' }).click();

  await page.getByRole('button', { name: 'Change target date' }).click();
  await page.getByLabel('New target date').fill((await page.getByLabel('New target date').getAttribute('min'))!);
  await page.getByLabel('Remark (required)').fill('Vendor slot moved');
  await page.getByRole('button', { name: 'Save new target' }).click();
  await expect(page.getByText(/Target pulled in/)).toBeVisible();
});

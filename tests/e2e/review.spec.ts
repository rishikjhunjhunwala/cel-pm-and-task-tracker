import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';

const dates = createRequire(import.meta.url)('../../server/pb_hooks/lib/dates.js') as {
  todayIST(ms: number): string;
  addDays(d: string, n: number): string;
  fmtShort(d: string): string;
};

// PC / projector: Admin loads a preset, unticks an absentee, agrees a next action and closes the review.
test('admin runs a review and closes it; the minutes show the agreed next action', async ({ page }) => {
  const today = dates.todayIST(Date.now());
  await page.goto('/login');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Review meeting' }).first().click();

  await page.getByLabel('Preset', { exact: true }).selectOption({ label: 'Weekly review' });
  await page.getByRole('button', { name: 'Load preset' }).click();
  await expect(page.getByRole('status').first()).toContainText('Weekly review');
  await page.getByRole('button', { name: 'Start review' }).click();

  const oil = page.locator('tr', { hasText: 'Hydraulic oil sampling schedule' });
  const seal = page.locator('tr', { hasText: 'Seal kit, L1 main cylinder' });
  await expect(oil).toBeVisible();
  await expect(seal).toBeVisible();
  await expect(page.getByText(/Arun Ghosh · 1 open/)).toBeVisible();

  await page.getByLabel('Arun Ghosh').uncheck(); // absentee: their tasks drop out
  await expect(oil).toHaveCount(0);
  await expect(seal).toBeVisible();

  await seal.getByLabel('Review remark').fill('Check PR is released this week');
  await seal.getByLabel('Agreed next action', { exact: true }).fill('Release PR and confirm delivery date with vendor');
  await seal.getByLabel('Agreed next action date').fill(dates.addDays(today, 3));
  await seal.getByRole('button', { name: 'Save entry' }).click();
  await expect(seal.getByText(`Review ${dates.fmtShort(today)}`)).toBeVisible();
  await expect(seal).toHaveClass(/rv-green/);

  // A new task raised in the meeting: source fixed to Review meeting, recorded in the minutes.
  await page.getByRole('button', { name: '+ New task' }).click();
  const form = page.getByRole('dialog', { name: 'New task in this review' });
  await form.getByLabel('Title').fill('Replace worn conveyor belt on L2');
  await form.getByLabel('Category').selectOption({ label: 'Improvement' });
  await form.getByLabel('Area / Equipment').selectOption({ label: 'Line 1' });
  await form.getByLabel('Owner', { exact: true }).selectOption({ label: 'S. Pal' });
  await expect(form.getByText('Source: Review meeting')).toBeVisible();
  await form.getByLabel('Priority').selectOption('P2');
  const target = form.getByLabel(/Target date/);
  await target.fill((await target.getAttribute('max'))!);
  await form.getByLabel('Done means').fill('New belt fitted and running without slip for a full shift');
  await form.getByRole('button', { name: 'Assign task' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('status').first()).toContainText(/T-\d{4} created for S\. Pal/);

  await page.getByRole('button', { name: 'Close review' }).click();
  await page.getByRole('button', { name: 'Confirm close' }).click();

  await expect(page).toHaveURL(/\/minutes\/\w+$/);
  await expect(page.getByText('1 next action agreed')).toBeVisible();
  await expect(page.getByText('1 new task')).toBeVisible();
  await expect(page.getByRole('row', { name: /Replace worn conveyor belt on L2.*New task/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Release PR and confirm delivery date with vendor' }).or(page.getByText(/Release PR and confirm delivery date/))).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Excel' }).click();
  expect((await download).suggestedFilename()).toBe(`review-minutes-${today}.xlsx`);

  await page.getByRole('link', { name: 'Meeting minutes' }).first().click();
  await expect(page.getByRole('row', { name: new RegExp(`^${dates.fmtShort(today)}-\\d{4}`) })).toBeVisible();
});

import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

// Controller ruling: instead of a wall-clock limit, the owner's update flow from My tasks must
// take at most 8 user interactions (taps, typed fields, selects). Each one is counted below.
const MAX_INTERACTIONS = 8;

test('owner updates the RCA task from My tasks in at most 8 interactions', async ({ page }) => {
  let interactions = 0;
  const step = () => void (interactions += 1);

  // Signing in is setup, not part of the flow being measured.
  await page.goto('/login');
  await page.getByLabel('Username').fill(process.env.TT_E2E_OWNER!);
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/my$/);

  const card = page.locator('article.tcard', { hasText: 'RCA – L2 main cylinder seal leak' });
  await expect(card.getByText('Update late')).toBeVisible();

  await card.getByRole('link', { name: 'RCA – L2 main cylinder seal leak' }).click(); // 1: open the task
  step();
  await page.getByRole('link', { name: 'Update task' }).click(); // 2: Update
  step();
  await page.getByLabel('Not kept').check(); // 3: Not kept
  step();
  await page.getByLabel('Latest update – what was done').fill('Seal collected, scoring marks found on rod surface at 2 places'); // 4
  step();
  await page.getByLabel('Next action', { exact: true }).fill('Measure the rod in the tool room and record the readings'); // 5
  step();
  const date = page.getByLabel('Next action date');
  await date.fill((await date.getAttribute('max'))!); // 6: pick a date in the window
  step();
  await page.getByRole('button', { name: 'Save update' }).click(); // 7: Save
  step();

  await expect(page).toHaveURL(/\/my$/);
  const after = page.locator('article.tcard', { hasText: 'RCA – L2 main cylinder seal leak' });
  await expect(after).toBeVisible();
  await expect(after.getByText('Update late')).toHaveCount(0);
  expect(interactions).toBeLessThanOrEqual(MAX_INTERACTIONS);
});

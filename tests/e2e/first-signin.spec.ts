import { expect, test } from '@playwright/test';

test('first sign-in: forced password change, confirm details, welcome, land on My tasks', async ({ page }) => {
  const user = process.env.TT_E2E_USER!;
  const temp = process.env.TT_E2E_TEMP!;

  await page.goto('/my');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('CENTURY EXTRUSIONS LIMITED')).toBeVisible();
  await expect(page.getByText('Maintenance Task Tracker')).toBeVisible();
  await expect(page.getByText('Forgot password? Contact the admin.')).toBeVisible();

  // wrong password shows the server message
  await page.getByLabel('Username').fill(user.toUpperCase());
  await page.getByLabel('Password').fill('definitely-wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();

  await page.getByLabel('Password').fill(temp);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/welcome\/1$/);

  // no other screen is reachable before the password is changed
  await page.goto('/my');
  await expect(page).toHaveURL(/\/welcome\/1$/);

  const save = page.getByRole('button', { name: 'Save password and continue' });
  await page.getByLabel('New password', { exact: true }).fill('abc1234'); // 7 characters
  await page.getByLabel('Confirm new password').fill('abc1234');
  await expect(save).toBeDisabled();
  await expect(page.getByText('○ At least 8 characters')).toBeVisible();

  // the temporary password itself is refused by the server
  await page.getByLabel('New password', { exact: true }).fill(temp);
  await page.getByLabel('Confirm new password').fill(temp);
  await save.click();
  await expect(page.getByRole('alert')).toContainText('different from the temporary one');
  await expect(page).toHaveURL(/\/welcome\/1$/);

  await page.getByLabel('New password', { exact: true }).fill('my-new-pass-1');
  await page.getByLabel('Confirm new password').fill('my-new-pass-1');
  await expect(save).toBeEnabled();
  await save.click();

  await expect(page).toHaveURL(/\/welcome\/2$/);
  await expect(page.getByText('Arun Ghosh', { exact: true })).toBeVisible();
  await expect(page.getByText('Maintenance', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm and continue' }).click();

  await expect(page).toHaveURL(/\/welcome\/3$/);
  await expect(page.getByText('Update before your next action date')).toBeVisible();
  await expect(page.getByText('Every update needs a next action and a date')).toBeVisible();
  await expect(page.getByText('P1 every 2 days · P2 every 5 days · P3 every 9 days')).toBeVisible();
  await expect(page.getByText(/Add to Home Screen/)).toBeHidden(); // desktop width
  await page.getByRole('button', { name: 'Go to My tasks' }).click();

  await expect(page).toHaveURL(/\/my$/);
  await expect(page.getByRole('heading', { name: 'My tasks' })).toBeVisible();
  await expect(page.getByText('Manage')).toHaveCount(0); // plain user

  // later sign-ins go straight to My tasks
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill('my-new-pass-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/my$/);
});

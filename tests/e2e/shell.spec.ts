import { expect, test } from '@playwright/test';

async function signIn(page: import('@playwright/test').Page, user: string, pw: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(pw);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('admin sees the shell with Manage menu and a date formatted by the shared @rules code', async ({ page }) => {
  await signIn(page, 'admin', process.env.TT_E2E_PW!);
  await expect(page).toHaveURL(/\/my$/);
  await expect(page.getByText('Manage')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Team dashboard' })).toBeVisible();
  // dates.fmt(todayIST(...)) => DD-MMM-YYYY
  await expect(page.locator('.sidebar .who .muted')).toHaveText(/^\d{2}-[A-Z][a-z]{2}-\d{4}$/);
});

for (const [user, message] of [
  ['lockeduser', 'Account locked. Contact the admin.'],
  ['inactiveuser', 'Account inactive. Contact the admin.'],
  ['expireduser', 'Temporary password expired. Contact the admin.'],
] as const) {
  test(`refused sign-in shows the server message: ${user}`, async ({ page }) => {
    await signIn(page, user, process.env.TT_E2E_PW!);
    await expect(page.getByRole('alert')).toHaveText(message);
    await expect(page).toHaveURL(/\/login$/);
  });
}

import { expect, test } from '@playwright/test';

const FIXTURE = 'tests/fixtures/users.xlsx';

// PC: Admin imports the sample file (5 ready, 2 errors, 1 duplicate), adds one user by hand,
// then deactivates a user who owns a task; the task becomes Unassigned.
test('admin imports users, adds one, and deactivates a leaver', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page.getByRole('tab', { name: 'Users and roles', selected: true })).toBeVisible();

  // Import
  await page.getByRole('link', { name: 'Import users' }).click();
  await page.getByLabel(/Upload filled template/).setInputFiles(FIXTURE);
  await expect(page.getByRole('status').first()).toContainText('5 ready');
  const badge = (t: string) => page.locator('.badge', { hasText: new RegExp(`^${t}$`) });
  await expect(badge('Ready')).toHaveCount(5);
  await expect(badge('Error')).toHaveCount(2);
  await expect(badge('Duplicate')).toHaveCount(1);
  await expect(page.getByRole('row', { name: /Pooja Rane/ })).toContainText('unknown department');
  await expect(page.getByRole('row', { name: /Imran Sheikh/ })).toContainText('invalid email');
  await page.getByRole('button', { name: 'Import 5 users' }).click();

  const temps = page.getByRole('region', { name: 'Temporary passwords' });
  await expect(temps.getByRole('row')).toHaveCount(6); // header + 5
  await expect(temps.getByTestId('temp-m.iyer')).toHaveText(/^\S{10}$/);
  await page.getByRole('link', { name: 'Back to Users and roles' }).click();
  for (const u of ['m.iyer', 'r.desai', 'k.menon', 's.kulkarni', 'd.nair']) {
    await expect(page.getByRole('row', { name: new RegExp(`\\b${u.replace('.', '\\.')}\\b`) })).toBeVisible();
  }
  await expect(page.getByRole('row', { name: /p\.rane|i\.sheikh|d\.nair2/ })).toHaveCount(0);

  // Add one user by hand
  await page.getByRole('button', { name: 'Add user' }).click();
  await page.getByLabel('Employee code').fill('E-2100');
  await page.getByLabel('Full name').fill('Tara Bose');
  await page.getByLabel(/^Username/).fill('t.bose');
  await page.getByLabel('Email', { exact: true }).fill('Tara.Bose@example.com');
  await page.getByLabel('Department').selectOption({ label: 'Stores' });
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByRole('region', { name: 'Temporary passwords' }).getByTestId('temp-t.bose')).toBeVisible();
  const users = page.getByRole('table', { name: 'Users' });
  const row = users.getByRole('row', { name: /t\.bose/ });
  await expect(row).toContainText('tara.bose@example.com');

  // Edit: promote to HOD
  await row.getByRole('button', { name: 'Edit Tara Bose' }).click();
  await page.getByLabel('Role', { exact: true }).selectOption('hod');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Tara Bose updated' })).toBeVisible();
  await expect(users.getByRole('row', { name: /t\.bose/ })).toContainText('HOD');

  // A leaver with an open task: the task becomes Unassigned
  await page.getByRole('link', { name: 'New task' }).first().click();
  await page.getByLabel('Title').fill('Compressor oil change schedule');
  await page.getByLabel('Category').selectOption({ label: 'Improvement' });
  await page.getByLabel('Area / Equipment').selectOption({ label: 'Line 1' });
  await page.getByLabel('Owner', { exact: true }).selectOption({ label: 'Sanjay Kulkarni' });
  await page.getByLabel('Source').selectOption({ label: 'Review meeting' });
  await page.getByLabel('Priority').selectOption('P3');
  const target = page.getByLabel(/Target date/);
  await target.fill((await target.getAttribute('max'))!);
  await page.getByLabel('Done means').fill('Oil change calendar published and first change done');
  await page.getByRole('button', { name: 'Assign task' }).click();
  await expect(page).toHaveURL(/\/assigned$/);
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('Compressor oil');
  await page.getByRole('link', { name: 'Compressor oil change schedule' }).click();
  await expect(page.getByText('Sanjay Kulkarni').first()).toBeVisible();
  const taskUrl = page.url();

  await page.getByRole('link', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Deactivate Sanjay Kulkarni' }).click();
  await page.getByRole('button', { name: 'Confirm deactivate' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sanjay Kulkarni is deactivated' })).toContainText('1 open task is now Unassigned');
  await expect(page.getByRole('row', { name: /s\.kulkarni/ })).toContainText('Inactive');

  await page.goto(taskUrl);
  await expect(page.locator('dd', { hasText: 'Unassigned' })).toBeVisible();
});

test('admin sees the email status, and a non-admin has no Settings', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await page.getByRole('tab', { name: 'Email settings' }).click();
  await expect(page.getByText('configured by IT in the PocketBase admin panel')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send test email' })).toBeDisabled(); // SMTP is off in the e2e server
  await page.getByRole('tab', { name: 'Categories and projects' }).click();
  await page.getByLabel('Project name').fill('Furnace rebuild');
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByRole('row', { name: /Furnace rebuild/ })).toContainText('Project');
  await page.getByLabel('Furnace rebuild available').click(); // saves, then the list reloads
  await expect(page.getByRole('status').filter({ hasText: 'hidden from New task' })).toBeVisible();
  await page.getByRole('link', { name: 'New task' }).first().click();
  await expect(page.getByLabel('Category').locator('option', { hasText: 'Furnace rebuild' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();

  await page.getByLabel('Username').fill('hodmaint');
  await page.getByLabel('Password').fill(process.env.TT_E2E_PW!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/my$/);
  await expect(page.getByRole('link', { name: 'Review meeting' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/my$/);
});

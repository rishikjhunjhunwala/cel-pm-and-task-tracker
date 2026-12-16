import { createServer, preview, build, type PreviewServer, type ViteDevServer } from 'vite';
import PocketBase from 'pocketbase';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startPb } from '../api/harness';

export const WEB_PORT = 5199;
const ADMIN_PW = 'Admin-pass-1';
const dates = createRequire(import.meta.url)('../../server/pb_hooks/lib/dates.js') as {
  todayIST(ms: number): string;
  addDays(d: string, n: number): string;
};
const root = fileURLToPath(new URL('../../web', import.meta.url));

/**
 * Starts a fresh PocketBase (same harness as the API tests), seeds an admin, a user imported
 * with a temporary password and three users whose sign-in is refused, and serves the web app
 * with /api proxied to that PocketBase. TT_E2E_MODE=preview serves the production build
 * (`vite build` + `vite preview`) instead of the dev server. Seeded credentials reach the
 * specs through environment variables.
 */
export default async function globalSetup() {
  const pb = await startPb();
  let web: ViteDevServer | PreviewServer | undefined;
  try {
    const dept = await pb.admin.collection('departments').getFirstListItem('name = "Maintenance"');
    const mk = (username: string, extra: Record<string, unknown> = {}) =>
      pb.admin.collection('users').create({
        email: `${username}@e2e.local`, username, name: `E2E ${username}`, emp_code: `E-${username}`,
        password: ADMIN_PW, passwordConfirm: ADMIN_PW, department: dept.id, role: 'user', active: true, ...extra,
      });
    await mk('admin', { role: 'admin', details_confirmed: true, welcome_seen: true });
    await mk('hodmaint', { name: 'E2E HOD', role: 'hod', details_confirmed: true, welcome_seen: true });
    await mk('lockeduser', { locked: true });
    await mk('inactiveuser', { active: false });
    await mk('expireduser', { must_change_password: true, temp_password_expires: '2020-01-01 00:00:00.000Z' });

    await mk('palowner', { name: 'S. Pal', details_confirmed: true, welcome_seen: true });
    process.env.TT_E2E_OWNER = 'palowner';

    const adminClient = new PocketBase(pb.url);
    await adminClient.collection('users').authWithPassword('admin', ADMIN_PW);
    const imp = await adminClient.send('/api/tt/users/import', {
      method: 'POST',
      body: {
        mode: 'ready_only',
        rows: [{ empCode: 'E-1001', name: 'Arun Ghosh', username: 'aghosh', email: 'aghosh@e2e.local', department: 'Maintenance', role: 'User', manpower: 'N' }],
      },
    });
    process.env.TT_E2E_USER = 'aghosh';
    process.env.TT_E2E_TEMP = imp.created[0].tempPassword;
    process.env.TT_E2E_PW = ADMIN_PW;

    await seedOwnerTasks(pb, adminClient);
    await seedReview(pb, adminClient);

    process.env.VITE_PB_URL = pb.url;
    const server = { port: WEB_PORT, strictPort: true, host: '127.0.0.1' };
    if (process.env.TT_E2E_MODE === 'preview') {
      await build({ root, logLevel: 'warn' });
      web = await preview({ root, preview: server, logLevel: 'warn' });
    } else {
      const dev = await createServer({ root, server, logLevel: 'warn' });
      await dev.listen();
      web = dev;
    }
  } catch (err) {
    await closeWeb(web);
    await pb.stop();
    throw err;
  }

  return async () => {
    await closeWeb(web);
    await pb.stop();
  };
}

async function closeWeb(web: ViteDevServer | PreviewServer | undefined) {
  if (!web) return;
  if ('close' in web) await web.close();
  else await web.httpServer.close();
}

/**
 * Two tasks for the owner-update spec, both assigned by admin to palowner. The RCA task has a
 * next action that was due yesterday and is still pending, so it shows "Update late" and the
 * update form asks for Kept / Not kept first.
 */
async function seedOwnerTasks(pb: Awaited<ReturnType<typeof startPb>>, adminClient: PocketBase) {
  const today = dates.todayIST(Date.now());
  const yesterday = dates.addDays(today, -1);
  const owner = await pb.admin.collection('users').getFirstListItem('username = "palowner"');
  const cat = (n: string) => pb.admin.collection('categories').getFirstListItem(`name = "${n}"`);
  const area = await pb.admin.collection('areas').getFirstListItem('name = "Line 2"');
  const make = async (title: string, category: string, priority: string, days: number) => {
    const res = await adminClient.send('/api/tt/tasks', {
      method: 'POST',
      body: {
        title, category: (await cat(category)).id, area: area.id, owner: owner.id, source: 'breakdown', priority,
        target: dates.addDays(today, days), doneMeans: 'Root cause confirmed with evidence and countermeasure agreed',
      },
    });
    return res.task.id as string;
  };
  const rca = await make('RCA – L2 main cylinder seal leak', 'Breakdown / RCA', 'P1', 2);
  await make('Seal kit, L1 main cylinder PR 10004521 / PO 45001234', 'Procurement & spares', 'P2', 10);
  await pb.admin.collection('tasks').update(rca, {
    latest_update: 'Leak confirmed at gland, seal to be removed at next stop',
    last_updated: dates.addDays(today, -3), next_action: 'Collect failed seal for inspection',
    next_action_date: yesterday, next_action_source: 'owner',
  });
  await pb.admin.collection('next_actions').create({
    task: rca, owner: owner.id, text: 'Collect failed seal for inspection', due: yesterday, source: 'owner', outcome: 'pending',
  });
}

/** For the review spec: a task for a second owner (the absentee) and a saved preset. */
async function seedReview(pb: Awaited<ReturnType<typeof startPb>>, adminClient: PocketBase) {
  const today = dates.todayIST(Date.now());
  const owner = await pb.admin.collection('users').getFirstListItem('username = "aghosh"');
  const cat = await pb.admin.collection('categories').getFirstListItem('name = "Improvement"');
  const area = await pb.admin.collection('areas').getFirstListItem('name = "Line 1"');
  await adminClient.send('/api/tt/tasks', {
    method: 'POST',
    body: {
      title: 'Hydraulic oil sampling schedule', category: cat.id, area: area.id, owner: owner.id, source: 'review', priority: 'P3',
      target: dates.addDays(today, 8), doneMeans: 'Quarterly sampling calendar published and first sample sent',
    },
  });
  await adminClient.send('/api/tt/review-presets', { method: 'POST', body: { name: 'Weekly review', filters: { includeWaiting: true } } });
}

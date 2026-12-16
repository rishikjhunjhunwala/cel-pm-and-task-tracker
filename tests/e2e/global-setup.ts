import { createServer, preview, build, type PreviewServer, type ViteDevServer } from 'vite';
import PocketBase from 'pocketbase';
import { fileURLToPath } from 'node:url';
import { startPb } from '../api/harness';

export const WEB_PORT = 5199;
const ADMIN_PW = 'Admin-pass-1';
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
    await mk('lockeduser', { locked: true });
    await mk('inactiveuser', { active: false });
    await mk('expireduser', { must_change_password: true, temp_password_expires: '2020-01-01 00:00:00.000Z' });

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

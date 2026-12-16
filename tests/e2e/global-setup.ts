import { createServer } from 'vite';
import PocketBase from 'pocketbase';
import { fileURLToPath } from 'node:url';
import { startPb } from '../api/harness';

export const WEB_PORT = 5199;
const ADMIN_PW = 'Admin-pass-1';

/**
 * Starts a fresh PocketBase (same harness as the API tests), seeds an admin, imports one new
 * user (temporary password), and serves the web app with Vite proxying /api to that PocketBase.
 * The seeded credentials are handed to the specs through environment variables.
 */
export default async function globalSetup() {
  const pb = await startPb();
  const dept = await pb.admin.collection('departments').getFirstListItem('name = "Maintenance"');
  await pb.admin.collection('users').create({
    email: 'admin@e2e.local', username: 'admin', name: 'E2E Admin', emp_code: 'E-ADMIN',
    password: ADMIN_PW, passwordConfirm: ADMIN_PW, department: dept.id, role: 'admin', active: true,
  });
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

  process.env.VITE_PB_URL = pb.url;
  const vite = await createServer({
    root: fileURLToPath(new URL('../../web', import.meta.url)),
    server: { port: WEB_PORT, strictPort: true, host: '127.0.0.1' },
    logLevel: 'warn',
  });
  await vite.listen();

  return async () => {
    await vite.close();
    await pb.stop();
  };
}

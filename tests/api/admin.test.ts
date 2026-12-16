import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import PocketBase, { ClientResponseError } from 'pocketbase';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
let smtp: SMTPServer;
const mails: { to: string; subject: string }[] = [];
const PW = 'Passw0rd-test';
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
const deptId: Record<string, string> = {};

async function mkUser(key: string, role: string, extra: Record<string, unknown> = {}) {
  const rec = await pb.admin.collection('users').create({
    email: `${key}@test.local`, username: key.toLowerCase(), name: key, emp_code: `E-${key}`,
    password: PW, passwordConfirm: PW, department: deptId.Maintenance, role, active: true, ...extra,
  });
  ids[key] = rec.id;
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(key.toLowerCase(), PW);
  clients[key] = c;
}
async function api(user: string, method: string, path: string, body?: unknown) {
  const res = await fetch(pb.url + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-TT-Today': '2026-12-16', Authorization: clients[user].authStore.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const post = (u: string, p: string, b: unknown = {}) => api(u, 'POST', p, b);
const irow = (n: string, extra: Record<string, unknown> = {}) => ({
  empCode: `X-${n}`, name: `New ${n}`, username: n, email: `${n}@test.local`,
  department: 'Maintenance', role: 'User', manpower: 'N', ...extra,
});

beforeAll(async () => {
  smtp = new SMTPServer({
    secure: false, disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true,
    onData(stream, session, cb) {
      simpleParser(stream).then((m) => {
        mails.push({ to: session.envelope.rcptTo[0].address, subject: m.subject || '' });
        cb();
      }, cb);
    },
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  pb = await startPb();
  for (const x of await pb.admin.collection('departments').getFullList()) deptId[x.name] = x.id;
  await mkUser('AD', 'admin');
  await mkUser('AD2', 'admin');
  await mkUser('OW', 'user');
}, 60_000);
afterAll(async () => {
  await pb?.stop();
  await new Promise((r) => smtp?.close(() => r(null)));
});

describe('admin-only access', () => {
  test.each([
    ['GET', '/api/tt/admin/users'],
    ['POST', '/api/tt/users/import/check'],
    ['POST', '/api/tt/users/someid/update'],
    ['GET', '/api/tt/admin/mail-status'],
    ['POST', '/api/tt/admin/test-mail'],
  ])('%s %s refuses a non-admin', async (method, path) => {
    const r = await api('OW', method, path, method === 'POST' ? {} : undefined);
    expect(r.status).toBe(403);
  });
});

describe('user list and import check', () => {
  test('admin list carries email, status and flags', async () => {
    const r = await api('AD', 'GET', '/api/tt/admin/users');
    expect(r.status).toBe(200);
    const ow = r.body.users.find((u: any) => u.id === ids.OW);
    expect(ow).toMatchObject({ email: 'OW@test.local'.toLowerCase(), username: 'ow', role: 'user', active: true, locked: false, department: deptId.Maintenance });
  });

  test('check returns the same statuses the import would, saving nothing', async () => {
    const rows = [
      irow('chk1'),
      irow('chk2', { department: 'Nowhere' }),
      irow('chk1'),
      irow('chk3', { empCode: 'E-OW' }),
    ];
    const r = await post('AD', '/api/tt/users/import/check', { rows });
    expect(r.status).toBe(200);
    expect(r.body.results.map((x: any) => x.status)).toEqual(['ready', 'error', 'duplicate', 'exists']);
    expect(r.body.results[3].msg).toMatch(/Employee code already exists/);
    expect((await pb.admin.collection('users').getFullList({ filter: 'username ~ "chk"' })).length).toBe(0);
    expect((await post('AD', '/api/tt/users/import/check', {})).status).toBe(400);
  });
});

describe('edit user', () => {
  test('edits name, email, department, role and manpower access; email lowercased; codes untouched', async () => {
    const r = await post('AD', `/api/tt/users/${ids.OW}/update`, {
      name: 'Owner Renamed', email: 'Owner.New@Test.Local', department: deptId.Stores, role: 'hod', manpowerAccess: true,
      username: 'hacker', empCode: 'HACK',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const rec = await pb.admin.collection('users').getOne(ids.OW);
    expect(rec).toMatchObject({
      name: 'Owner Renamed', email: 'owner.new@test.local', department: deptId.Stores, role: 'hod',
      manpower_access: true, username: 'ow', emp_code: 'E-OW',
    });
  });

  test('refuses bad input and a duplicate email', async () => {
    const base = { name: 'X', email: 'x@test.local', department: deptId.Stores, role: 'user', manpowerAccess: false };
    const bad = async (patch: Record<string, unknown>, field: string) => {
      const r = await post('AD', `/api/tt/users/${ids.OW}/update`, { ...base, ...patch });
      expect(r.status).toBe(400);
      expect(r.body.errors[0].field).toBe(field);
    };
    await bad({ name: ' ' }, 'name');
    await bad({ email: 'nope' }, 'email');
    await bad({ email: 'AD@test.local' }, 'email');
    await bad({ department: 'nosuchdept' }, 'department');
    await bad({ role: 'boss' }, 'role');
    expect((await post('AD', '/api/tt/users/nosuchid/update', base)).status).toBe(404);
  });

  test('an admin cannot change their own role; another admin can be demoted while one remains', async () => {
    const own = await post('AD', `/api/tt/users/${ids.AD}/update`, {
      name: 'AD', email: 'ad@test.local', department: deptId.Maintenance, role: 'user', manpowerAccess: false,
    });
    expect(own.status).toBe(400);
    expect(own.body.errors[0].field).toBe('role');
    const same = await post('AD', `/api/tt/users/${ids.AD}/update`, {
      name: 'AD renamed', email: 'ad@test.local', department: deptId.Maintenance, role: 'admin', manpowerAccess: false,
    });
    expect(same.status).toBe(200);
    const other = await post('AD', `/api/tt/users/${ids.AD2}/update`, {
      name: 'AD2', email: 'ad2@test.local', department: deptId.Maintenance, role: 'user', manpowerAccess: false,
    });
    expect(other.status).toBe(200);
  });
});

describe('mail status and test mail', () => {
  test('SMTP off: status says so and a test mail is refused', async () => {
    const s = await api('AD', 'GET', '/api/tt/admin/mail-status');
    expect(s.status).toBe(200);
    expect(s.body.enabled).toBe(false);
    const t = await post('AD', '/api/tt/admin/test-mail');
    expect(t.status).toBe(400);
    expect(t.body.errors[0].msg).toMatch(/not enabled/i);
  });

  test('SMTP on: status shows host and sender (no credentials); test mail goes to the caller', async () => {
    const addr = smtp.server.address() as { port: number };
    await pb.admin.settings.update({
      smtp: { enabled: true, host: '127.0.0.1', port: addr.port, tls: false },
      meta: { senderName: 'CEL Task Tracker', senderAddress: 'tracker@test.local' },
    });
    const s = await api('AD', 'GET', '/api/tt/admin/mail-status');
    expect(s.body).toEqual({ enabled: true, host: '127.0.0.1', senderAddress: 'tracker@test.local' });
    expect(Object.keys(s.body).sort()).toEqual(['enabled', 'host', 'senderAddress']);
    const t = await post('AD', '/api/tt/admin/test-mail');
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect(t.body).toEqual({ ok: true, to: 'ad@test.local' });
    await expect.poll(() => mails.some((m) => m.to === 'ad@test.local' && /test/i.test(m.subject))).toBe(true);
  });
});

describe('departments and categories', () => {
  test('admin adds and renames a department and sets shared visibility; others cannot create', async () => {
    const d = await clients.AD.collection('departments').create({ name: 'Safety', shared_visibility: false });
    await clients.AD.collection('departments').update(d.id, { name: 'EHS', shared_visibility: true });
    expect(await pb.admin.collection('departments').getOne(d.id)).toMatchObject({ name: 'EHS', shared_visibility: true });
    await expect(clients.OW.collection('departments').create({ name: 'Sneaky' })).rejects.toBeInstanceOf(ClientResponseError);
  });

  test('admin adds a project category and toggles it; others cannot', async () => {
    const c = await clients.AD.collection('categories').create({ name: 'Project Alpha', kind: 'project', restricted: false, active: true, sort: 20 });
    await clients.AD.collection('categories').update(c.id, { active: false });
    expect((await pb.admin.collection('categories').getOne(c.id)).active).toBe(false);
    await expect(clients.OW.collection('categories').create({ name: 'Sneaky', kind: 'project' })).rejects.toBeInstanceOf(ClientResponseError);
    await expect(clients.OW.collection('categories').update(c.id, { active: true })).rejects.toBeInstanceOf(ClientResponseError);
  });

  test('New task refuses an inactive category (400 on field category)', async () => {
    const cat = await pb.admin.collection('categories').create({ name: 'Retired', kind: 'project', restricted: false, active: false, sort: 30 });
    const area = await pb.admin.collection('areas').getFirstListItem('');
    const r = await post('AD', '/api/tt/tasks', {
      title: 'Anything at all here', category: cat.id, area: area.id, owner: ids.AD, source: 'self', priority: 'P2',
      target: '2026-12-23', doneMeans: 'Something checkable is finished and shown',
    });
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toContain('category');
  });
});

describe('threshold validation', () => {
  const ok = async () => (await pb.admin.collection('settings').getFullList())[0];
  test('bad values are refused with 400, from admin and superuser alike; a valid update succeeds', async () => {
    const s = await ok();
    const cases: Record<string, unknown>[] = [
      { max_days: 0 }, { max_days: -1 }, { active_count: 1.5 }, { load_warning: 'x' }, { commitment_target: 101 },
      { f2_days: 366 }, { windows: {} }, { windows: { P1: 0, P2: 5, P3: 9 } }, { windows: { P1: 2, P2: 5.5, P3: 9 } },
      { e1_days: { P1: 2, P2: 'x', P3: 7 } }, { windows: [2, 5, 9] },
    ];
    for (const c of cases) {
      await expect(clients.AD.collection('settings').update(s.id, c), JSON.stringify(c)).rejects.toMatchObject({ status: 400 });
      await expect(pb.admin.collection('settings').update(s.id, c), JSON.stringify(c)).rejects.toMatchObject({ status: 400 });
    }
    const after = await ok();
    expect(after.windows).toEqual(s.windows);
    expect(after.max_days).toBe(s.max_days);
    await clients.AD.collection('settings').update(s.id, { windows: { P1: 3, P2: 6, P3: 10 }, commitment_target: 90 });
    expect(await ok()).toMatchObject({ windows: { P1: 3, P2: 6, P3: 10 }, commitment_target: 90 });
    await clients.AD.collection('settings').update(s.id, { windows: s.windows, commitment_target: s.commitment_target });
  });
});

describe('category and gate rules', () => {
  test('categories: only unrestricted project categories can be created; kind and restricted cannot be changed', async () => {
    const col = clients.AD.collection('categories');
    await expect(col.create({ name: 'Sneaky type', kind: 'type' })).rejects.toMatchObject({ status: 400 });
    await expect(col.create({ name: 'Sneaky restricted', kind: 'project', restricted: true })).rejects.toMatchObject({ status: 400 });
    await expect(col.create({ name: 'No kind' })).rejects.toMatchObject({ status: 400 });
    const manpower = await pb.admin.collection('categories').getFirstListItem('name = "Manpower"');
    await expect(col.update(manpower.id, { restricted: false })).rejects.toMatchObject({ status: 404 });
    await expect(col.update(manpower.id, { kind: 'project' })).rejects.toMatchObject({ status: 404 });
    expect((await pb.admin.collection('categories').getOne(manpower.id)).restricted).toBe(true);
    await expect(col.update(manpower.id, { active: manpower.active })).resolves.toBeTruthy();
  });

  test('a locked admin or one who must change password cannot create a department or category', async () => {
    await mkUser('LK', 'admin');
    await pb.admin.collection('users').update(ids.LK, { locked: true });
    await expect(clients.LK.collection('departments').create({ name: 'Locked dept' })).rejects.toMatchObject({ status: 400 });
    await expect(clients.LK.collection('categories').create({ name: 'Locked cat', kind: 'project' })).rejects.toMatchObject({ status: 400 });
    await pb.admin.collection('users').update(ids.LK, { locked: false, must_change_password: true });
    await expect(clients.LK.collection('departments').create({ name: 'Temp dept' })).rejects.toMatchObject({ status: 400 });
    expect(await pb.admin.collection('departments').getFullList({ filter: 'name ~ "dept"' })).toHaveLength(0);
  });
});

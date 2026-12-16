import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import PocketBase, { ClientResponseError } from 'pocketbase';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
const PW = 'Passw0rd-test';
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
const deptId: Record<string, string> = {};
let catId = '';
let areaId = '';

async function mkUser(key: string, role: string, extra: Record<string, unknown> = {}) {
  const rec = await pb.admin.collection('users').create({
    email: `${key}@test.local`, username: key.toLowerCase(), name: key, emp_code: `E-${key}`,
    password: PW, passwordConfirm: PW, department: deptId.Maintenance, role, active: true, ...extra,
  });
  ids[key] = rec.id;
  return rec;
}
async function signIn(key: string, identity = key, password = PW) {
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(identity, password);
  clients[key] = c;
  return c;
}
async function api(user: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (user) headers.Authorization = clients[user].authStore.token;
  const res = await fetch(pb.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const post = (u: string | null, p: string, b: unknown = {}) => api(u, 'POST', p, b);
async function authError(identity: string, password: string): Promise<string> {
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  try {
    await c.collection('users').authWithPassword(identity, password);
  } catch (e) {
    return (e as ClientResponseError).response.message as string;
  }
  return 'OK';
}
async function mkTask(code: string, owner: string, assigner: string, status = 'open') {
  return pb.admin.collection('tasks').create({
    code, title: code, category: catId, area: areaId, owner: ids[owner], owner_department: deptId.Maintenance,
    assigner: ids[assigner], source: 'review', priority: 'P2', done_means: 'done',
    original_target: '2026-12-23', current_target: '2026-12-23', status, target_changes: 0,
  });
}
const irow = (n: string, extra: Record<string, unknown> = {}) => ({
  empCode: `X-${n}`, name: `New ${n}`, username: n, email: `${n}@test.local`,
  department: 'Maintenance', role: 'User', manpower: 'N', ...extra,
});

beforeAll(async () => {
  pb = await startPb();
  for (const d of await pb.admin.collection('departments').getFullList()) deptId[d.name] = d.id;
  catId = (await pb.admin.collection('categories').getFirstListItem('restricted = false')).id;
  areaId = (await pb.admin.collection('areas').getFirstListItem('')).id;
  await mkUser('AD', 'admin');
  await mkUser('OW', 'user');
  await mkUser('AS', 'user');
  await mkUser('LK', 'user');
  await mkUser('PL', 'user');
  for (const k of ['AD', 'OW', 'AS']) await signIn(k);
}, 60_000);
afterAll(async () => { await pb?.stop(); });

describe('lockout and sign-in refusals', () => {
  test('5 wrong passwords lock the account; the correct one is then refused', async () => {
    for (let i = 0; i < 5; i++) expect(await authError('LK', 'wrong-pass-' + i)).not.toMatch(/locked/i);
    expect(await authError('LK', PW)).toMatch(/locked/i);
    const rec = await pb.admin.collection('users').getOne(ids.LK);
    expect(rec.locked).toBe(true);
    // admin unlock restores access
    expect((await post('AD', `/api/tt/users/${ids.LK}/unlock`)).status).toBe(200);
    expect(await authError('LK', PW)).toBe('OK');
  });

  test('a success resets the failure counter', async () => {
    for (let i = 0; i < 4; i++) await authError('PL', 'bad' + i);
    expect(await authError('PL', PW)).toBe('OK');
    expect((await pb.admin.collection('users').getOne(ids.PL)).failed_logins).toBe(0);
    for (let i = 0; i < 4; i++) await authError('PL', 'bad' + i);
    expect(await authError('PL', PW)).toBe('OK');
  });

  test('username sign-in is case-insensitive', async () => {
    expect(await authError('Ow', PW)).toBe('OK');
  });

  test('inactive users are refused', async () => {
    await mkUser('IN', 'user', { active: false });
    expect(await authError('IN', PW)).toMatch(/inactive/i);
  });

  test('sensitive fields are hidden from non-superusers', async () => {
    const rec: any = await clients.OW.collection('users').getOne(ids.OW);
    for (const f of ['failed_logins', 'locked', 'temp_password_expires', 'must_change_password']) {
      expect(rec[f]).toBeUndefined();
    }
  });
});

describe('mixed-case identities and concurrency', () => {
  test('identities are stored lowercase; gates apply by username and email in any case', async () => {
    const u = await pb.admin.collection('users').create({
      email: 'Mixed@Test.local', username: 'MixedUser', name: 'm', emp_code: 'E-mx',
      password: PW, passwordConfirm: PW, department: deptId.Maintenance, role: 'user', active: true,
    });
    expect([u.username, u.email]).toEqual(['mixeduser', 'mixed@test.local']);
    await pb.admin.collection('users').update(u.id, { username: 'MixedUser' });
    expect((await pb.admin.collection('users').getOne(u.id)).username).toBe('mixeduser');

    await pb.admin.collection('users').update(u.id, { locked: true });
    for (const idn of ['MixedUser', 'mixeduser', 'Mixed@Test.local', 'MIXED@test.local']) {
      expect(await authError(idn, PW)).toMatch(/locked/i);
    }
    await pb.admin.collection('users').update(u.id, { locked: false, active: false });
    for (const idn of ['MixedUser', 'Mixed@Test.local']) expect(await authError(idn, PW)).toMatch(/inactive/i);
    await pb.admin.collection('users').update(u.id, { active: true });
    for (let i = 0; i < 5; i++) await authError('MixedUser', 'bad' + i);
    const rec = await pb.admin.collection('users').getOne(u.id);
    expect(rec.locked).toBe(true);
    expect(rec.failed_logins).toBe(5);
    expect(await authError('Mixed@Test.local', PW)).toMatch(/locked/i);
  });

  test('concurrent wrong passwords all count and lock the account', async () => {
    await mkUser('CC', 'user');
    await Promise.all(Array.from({ length: 12 }, (_, i) => authError('CC', 'bad' + i)));
    const rec = await pb.admin.collection('users').getOne(ids.CC);
    expect(rec.locked).toBe(true);
    expect(rec.failed_logins).toBeGreaterThanOrEqual(5);
    expect(await authError('CC', PW)).toMatch(/locked/i);
  });
});

describe('lockout under concurrency', () => {
  test('4 wrong then the correct password still signs in (5th attempt is not a failure)', async () => {
    await mkUser('FO', 'user');
    for (let i = 0; i < 4; i++) await authError('FO', 'bad' + i);
    expect(await authError('FO', PW)).toBe('OK');
    expect((await pb.admin.collection('users').getOne(ids.FO)).failed_logins).toBe(0);
  });

  test('bursts with the correct password in the middle never get a token once locked', async () => {
    for (let round = 0; round < 4; round++) {
      const key = 'BU' + round;
      await mkUser(key, 'user');
      const res = await Promise.all(Array.from({ length: 30 }, (_, i) =>
        authError(key, i === 15 ? PW : 'bad' + i)));
      expect(res.filter((r) => r === 'OK').length).toBeLessThanOrEqual(1);
      const rec = await pb.admin.collection('users').getOne(ids[key]);
      expect(rec.locked).toBe(true);
      expect(await authError(key, PW)).toMatch(/locked/i);
    }
    // already locked: nothing in a burst gets through
    await pb.admin.collection('users').update(ids.BU0, { locked: false, failed_logins: 0 });
    for (let i = 0; i < 5; i++) await authError('BU0', 'bad' + i);
    const res = await Promise.all(Array.from({ length: 30 }, (_, i) => authError('BU0', i === 15 ? PW : 'bad' + i)));
    expect(res.filter((r) => r === 'OK')).toHaveLength(0);
  });

  test('a locked user\'s existing token is refused everywhere', async () => {
    await mkUser('TK', 'admin');
    const c = await signIn('TK');
    await mkTask('TK-1', 'OW', 'AS');
    expect((await c.collection('tasks').getList(1, 50)).items.length).toBeGreaterThan(0);
    await pb.admin.collection('users').update(ids.TK, { locked: true });
    expect((await api('TK', 'GET', '/api/tt/me')).status).toBe(403);
    expect((await post('TK', `/api/tt/users/${ids.OW}/unlock`)).status).toBe(403);
    expect((await c.collection('tasks').getList(1, 50)).items).toHaveLength(0);
  });
});

describe('admin endpoints', () => {
  test('non-admins get 403 on every admin endpoint', async () => {
    expect((await post('OW', '/api/tt/users/import', { rows: [], mode: 'ready_only' })).status).toBe(403);
    for (const a of ['reset-password', 'unlock', 'deactivate']) {
      expect((await post('OW', `/api/tt/users/${ids.AS}/${a}`)).status).toBe(403);
    }
    expect((await post(null, '/api/tt/users/import', { rows: [] })).status).toBe(401);
  });

  test('import: all_or_nothing with one error creates none; ready_only creates the ready rows', async () => {
    const rows = [irow('n1'), irow('n2', { department: 'Purchse' }), irow('n3')];
    const a = await post('AD', '/api/tt/users/import', { rows, mode: 'all_or_nothing' });
    expect(a.status).toBe(200);
    expect(a.body.created).toHaveLength(0);
    expect(a.body.skipped.some((s: any) => s.msg === 'unknown department')).toBe(true);
    expect((await pb.admin.collection('users').getList(1, 1, { filter: 'username = "n1"' })).totalItems).toBe(0);

    const b = await post('AD', '/api/tt/users/import', { rows, mode: 'ready_only' });
    expect(b.body.created.map((c: any) => c.username)).toEqual(['n1', 'n3']);
    expect(b.body.skipped).toHaveLength(1);
    const tp: string = b.body.created[0].tempPassword;
    expect(tp).toMatch(/^[^0O1lI]{10}$/);
    const rec = await pb.admin.collection('users').getFirstListItem('username = "n1"');
    expect(rec.active).toBe(true);
    expect(rec.must_change_password).toBe(true);
    const hours = (Date.parse(rec.temp_password_expires.replace(' ', 'T')) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71);
    expect(hours).toBeLessThan(73);

    // existing rows are skipped, never overwritten
    const c = await post('AD', '/api/tt/users/import', { rows: [irow('n1', { name: 'Changed' })], mode: 'ready_only' });
    expect(c.body.created).toHaveLength(0);
    expect(c.body.skipped[0].status).toBe('exists');
    expect((await pb.admin.collection('users').getFirstListItem('username = "n1"')).name).toBe('New n1');
  });

  test('first sign-in: gate, /me, password rules, fresh token', async () => {
    const imp = await post('AD', '/api/tt/users/import', { rows: [irow('fs')], mode: 'ready_only' });
    const temp: string = imp.body.created[0].tempPassword;
    await mkTask('FS-1', 'OW', 'AS');
    const c = await signIn('FS', 'fs', temp);

    ids.FS = imp.body.created[0].id;
    const me = await api('FS', 'GET', '/api/tt/me');
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ must_change_password: true, details_confirmed: false, welcome_seen: false });

    // gated: nothing visible, task endpoints refuse
    const list = await c.collection('tasks').getList(1, 10);
    expect(list.items).toHaveLength(0);
    expect((await api('FS', 'GET', '/api/tt/tasks/anything/history')).status).toBe(403);

    expect((await post('FS', '/api/tt/me/password', { newPassword: temp })).status).toBe(400);
    expect((await post('FS', '/api/tt/me/password', { newPassword: 'abc1234' })).status).toBe(400);
    const ok = await post('FS', '/api/tt/me/password', { newPassword: 'Brand-new-pw1' });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    // the fresh token works, the old one does not
    expect((await fetch(pb.url + '/api/tt/me', { headers: { Authorization: ok.body.token } })).status).toBe(200);
    expect((await api('FS', 'GET', '/api/tt/me')).status).toBe(401);
    clients.FS.authStore.save(ok.body.token, null);
    const rec = await pb.admin.collection('users').getOne(ids.FS);
    expect(rec.must_change_password).toBe(false);
    expect(await authError('fs', 'Brand-new-pw1')).toBe('OK');

    // later changes need the current password
    expect((await post('FS', '/api/tt/me/password', { newPassword: 'Another-pw-22' })).status).toBe(400);
    const bad = await post('FS', '/api/tt/me/password', { currentPassword: 'nope', newPassword: 'Another-pw-22' });
    expect(bad.status).toBe(400);
    expect(bad.body.errors[0].field).toBe('currentPassword');
    const later = await post('FS', '/api/tt/me/password', { currentPassword: 'Brand-new-pw1', newPassword: 'Another-pw-22' });
    expect(later.status).toBe(200);
    clients.FS.authStore.save(later.body.token, null);

    expect((await post('FS', '/api/tt/me/welcome-seen')).status).toBe(200);
    expect((await post('FS', '/api/tt/me/confirm-details', { ok: true })).status).toBe(200);
    const me2 = await api('FS', 'GET', '/api/tt/me');
    expect(me2.body.user).toMatchObject({ must_change_password: false, details_confirmed: true, welcome_seen: true });
  });

  test('a must_change_password user cannot see tasks until the password is set', async () => {
    await mkTask('MC-1', 'OW', 'AS');
    const u = await mkUser('MC', 'admin', { must_change_password: true });
    const c = await signIn('MC');
    expect((await c.collection('tasks').getList(1, 50)).items).toHaveLength(0);
    await expect(c.collection('tasks').getOne((await pb.admin.collection('tasks').getFirstListItem('code = "MC-1"')).id))
      .rejects.toMatchObject({ status: 404 });
    await pb.admin.collection('users').update(u.id, { must_change_password: false });
    expect((await c.collection('tasks').getList(1, 50)).items.length).toBeGreaterThan(0);
  });

  test('expired temporary password is refused at sign-in', async () => {
    const imp = await post('AD', '/api/tt/users/import', { rows: [irow('ex')], mode: 'ready_only' });
    const temp = imp.body.created[0].tempPassword;
    const id = imp.body.created[0].id;
    await pb.admin.collection('users').update(id, { temp_password_expires: '2026-01-01 00:00:00.000Z' });
    expect(await authError('ex', temp)).toMatch(/Temporary password expired/);
    // reset-password issues a fresh one, 72h, and unlocks
    const r = await post('AD', `/api/tt/users/${id}/reset-password`);
    expect(r.status).toBe(200);
    expect(r.body.tempPassword).toMatch(/^[^0O1lI]{10}$/);
    expect(await authError('ex', r.body.tempPassword)).toBe('OK');
    expect(await authError('ex', temp)).not.toBe('OK');
  });

  test('deactivate: owned open tasks become Unassigned, assigned ones go to the first admin', async () => {
    await mkUser('LV', 'user');
    const t1 = await mkTask('LV-1', 'LV', 'AS');
    const t2 = await mkTask('LV-2', 'LV', 'AS', 'in_progress');
    const t3 = await mkTask('LV-3', 'OW', 'LV');
    const t4 = await mkTask('LV-4', 'LV', 'AS', 'done');
    const r = await post('AD', `/api/tt/users/${ids.LV}/deactivate`);
    expect(r.status).toBe(200);
    expect((await pb.admin.collection('users').getOne(ids.LV)).active).toBe(false);
    for (const t of [t1, t2]) {
      const rec = await pb.admin.collection('tasks').getOne(t.id);
      expect(rec.owner).toBe('');
      const ev = await pb.admin.collection('task_events').getFullList({ filter: `task = "${t.id}" && type = "reassign"` });
      expect(ev[0].data.reason).toBe('Owner deactivated');
      // still visible to the assigner
      expect((await signIn('AS').then((c) => c.collection('tasks').getOne(t.id))).id).toBe(t.id);
    }
    const r3 = await pb.admin.collection('tasks').getOne(t3.id);
    expect(r3.assigner).toBe(ids.AD);
    expect(r3.owner).toBe(ids.OW);
    const ev3 = await pb.admin.collection('task_events').getFullList({ filter: `task = "${t3.id}" && type = "reassign"` });
    expect(ev3[0].data.reason).toBe('Assigner deactivated');
    expect((await pb.admin.collection('tasks').getOne(t4.id)).owner).toBe(ids.LV);
    expect(await authError('LV', PW)).toMatch(/inactive/i);
  });
});

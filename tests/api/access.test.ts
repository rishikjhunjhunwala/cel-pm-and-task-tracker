import { afterAll, beforeAll, expect, test } from 'vitest';
import PocketBase from 'pocketbase';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
const PW = 'Passw0rd-test';
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
let deptId: Record<string, string> = {};
let catId: Record<string, string> = {};
let areaId = '';
const taskIds: Record<string, string> = {};

async function mkUser(key: string, dept: string, role: string, extra: Record<string, unknown> = {}) {
  const rec = await pb.admin.collection('users').create({
    email: `${key}@test.local`,
    username: key,
    name: key,
    emp_code: `E-${key}`,
    password: PW,
    passwordConfirm: PW,
    department: deptId[dept],
    role,
    active: true,
    ...extra,
  });
  ids[key] = rec.id;
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(key, PW); // sign in by username
  clients[key] = c;
}

let n = 0;
async function mkTask(owner: string, assigner: string, cat: string, extra: Record<string, unknown> = {}) {
  n++;
  const rec = await pb.admin.collection('tasks').create({
    code: `T-${String(n).padStart(4, '0')}`,
    title: `task ${n}`,
    category: catId[cat],
    area: areaId,
    owner: ids[owner],
    owner_department: deptOf[owner],
    assigner: ids[assigner],
    source: 'review',
    priority: 'P2',
    done_means: 'done',
    original_target: '2026-12-20 00:00:00.000Z',
    current_target: '2026-12-20 00:00:00.000Z',
    status: 'open',
    ...extra,
  });
  return rec.id;
}
const deptOf: Record<string, string> = {};

async function canView(user: string, taskId: string) {
  const list = await clients[user].collection('tasks').getFullList({ filter: `id="${taskId}"` });
  let viewOk = true;
  try {
    await clients[user].collection('tasks').getOne(taskId);
  } catch {
    viewOk = false;
  }
  expect(viewOk).toBe(list.length === 1);
  return viewOk;
}

beforeAll(async () => {
  pb = await startPb();
  for (const d of await pb.admin.collection('departments').getFullList()) deptId[d.name] = d.id;
  for (const c of await pb.admin.collection('categories').getFullList()) catId[c.name] = c.id;
  areaId = (await pb.admin.collection('areas').getFirstListItem('name="General"')).id;

  const spec: [string, string, string, Record<string, unknown>?][] = [
    ['admin1', 'Maintenance', 'admin'],
    ['A', 'Maintenance', 'user'],
    ['B', 'Maintenance', 'user'],
    ['PH', 'Purchase', 'hod'],
    ['P', 'Purchase', 'user'],
    ['H', 'HR', 'user', { manpower_access: true }],
    ['S', 'Stores', 'user'],
  ];
  for (const [k, d, r, e] of spec) {
    deptOf[k] = deptId[d];
    await mkUser(k, d, r, e);
  }
  taskIds.maint = await mkTask('B', 'B', 'Breakdown / RCA');
  taskIds.purchase = await mkTask('P', 'P', 'Breakdown / RCA');
  taskIds.manpower = await mkTask('H', 'S', 'Manpower');
});
afterAll(async () => {
  await pb?.stop();
});

test('seed data present', async () => {
  const depts = await pb.admin.collection('departments').getFullList();
  expect(depts.length).toBe(7);
  const cats = await pb.admin.collection('categories').getFullList({ sort: 'sort' });
  expect(cats.map((c) => c.name)).toEqual([
    'Breakdown / RCA', 'Corrective action', 'Improvement', 'Procurement & spares',
    'Reporting & data', 'Manpower', 'Compliance & statutory',
  ]);
  expect(cats.find((c) => c.name === 'Manpower')!.restricted).toBe(true);
  expect((await pb.admin.collection('areas').getFullList()).length).toBe(9);
  const s = await pb.admin.collection('settings').getFullList();
  expect(s.length).toBe(1);
  expect(s[0].windows).toEqual({ P1: 2, P2: 5, P3: 9 });
  expect(s[0].active_count).toBe(5);
});

test("A sees B's maintenance task", async () => {
  expect(await canView('A', taskIds.maint)).toBe(true);
});

test('P sees maintenance task only if assigner/owner/support', async () => {
  expect(await canView('P', taskIds.maint)).toBe(false);
  await pb.admin.collection('tasks').update(taskIds.maint, { support: [ids.P] });
  expect(await canView('P', taskIds.maint)).toBe(true);
  await pb.admin.collection('tasks').update(taskIds.maint, { support: [] });
});

test('Purchase HOD sees tasks owned by P', async () => {
  expect(await canView('PH', taskIds.purchase)).toBe(true);
  expect(await canView('A', taskIds.purchase)).toBe(false);
});

test('S cannot see a Manpower task even as assigner unless manpower_access', async () => {
  expect(await canView('S', taskIds.manpower)).toBe(false);
  expect(await canView('A', taskIds.manpower)).toBe(false);
});

test('H sees Manpower task; admin sees everything', async () => {
  expect(await canView('H', taskIds.manpower)).toBe(true);
  expect(await canView('admin1', taskIds.manpower)).toBe(true);
  expect(await canView('admin1', taskIds.purchase)).toBe(true);
});

test('inactive user sees nothing', async () => {
  // sign-in is refused for inactive users, so deactivate while a session is already open
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword('B', PW);
  await pb.admin.collection('users').update(ids.B, { active: false });
  const list = await c.collection('tasks').getFullList();
  expect(list.length).toBe(0);
  await pb.admin.collection('users').update(ids.B, { active: true });
});

test('child collections follow task visibility', async () => {
  const ev = await pb.admin.collection('task_events').create({
    task: taskIds.manpower, type: 'created', source: 'system',
  });
  const na = await pb.admin.collection('next_actions').create({
    task: taskIds.manpower, owner: ids.H, text: 'x', due: '2026-12-20 00:00:00.000Z',
  });
  expect((await clients.H.collection('task_events').getFullList()).map((r) => r.id)).toContain(ev.id);
  expect((await clients.S.collection('task_events').getFullList()).map((r) => r.id)).not.toContain(ev.id);
  expect((await clients.H.collection('next_actions').getFullList()).map((r) => r.id)).toContain(na.id);
  expect((await clients.S.collection('next_actions').getFullList()).map((r) => r.id)).not.toContain(na.id);
});

test('users list: authenticated active only; reference data readable', async () => {
  expect((await clients.A.collection('users').getFullList()).length).toBe(7);
  expect((await clients.A.collection('departments').getFullList()).length).toBe(7);
  expect((await clients.A.collection('settings').getFullList()).length).toBe(1);
  const anon = await fetch(pb.url + '/api/collections/users/records');
  if (anon.status === 200) expect((await anon.json()).items).toEqual([]);
  else expect(anon.status).toBe(403);
});

test('only admin can update settings', async () => {
  const s = (await pb.admin.collection('settings').getFullList())[0];
  await expect(clients.A.collection('settings').update(s.id, { max_days: 3 })).rejects.toMatchObject({ status: 404 });
  const r = await clients.admin1.collection('settings').update(s.id, { max_days: 14 });
  expect(r.max_days).toBe(14);
});

test('non-admin PATCH on tasks is refused', async () => {
  const res = await fetch(`${pb.url}/api/collections/tasks/records/${taskIds.maint}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: clients.B.authStore.token },
    body: JSON.stringify({ title: 'hacked' }),
  });
  expect([403, 404]).toContain(res.status);
});

test('DELETE any task as admin user via API is refused', async () => {
  const res = await fetch(`${pb.url}/api/collections/tasks/records/${taskIds.maint}`, {
    method: 'DELETE',
    headers: { Authorization: clients.admin1.authStore.token },
  });
  expect([403, 404]).toContain(res.status);
});

test('users.active defaults to true when not supplied', async () => {
  const rec = await pb.admin.collection('users').create({
    email: 'dflt@test.local', username: 'dflt', name: 'dflt', emp_code: 'E-dflt',
    password: PW, passwordConfirm: PW, department: deptId['Stores'], role: 'user',
  });
  expect(rec.active).toBe(true);
  const off = await pb.admin.collection('users').create({
    email: 'off@test.local', username: 'off', name: 'off', emp_code: 'E-off',
    password: PW, passwordConfirm: PW, department: deptId['Stores'], role: 'user', active: false,
  });
  expect(off.active).toBe(false);
});

test('only admin can update departments', async () => {
  await expect(clients.A.collection('departments').update(deptId['HR'], { name: 'X' })).rejects.toMatchObject({ status: 404 });
  const r = await clients.admin1.collection('departments').update(deptId['HR'], { shared_visibility: false });
  expect(r.name).toBe('HR');
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test('attachment files are protected by task visibility', async () => {
  const form = new FormData();
  form.append('task', taskIds.manpower);
  form.append('uploaded_by', ids.H);
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'doc.png');
  const att = await pb.admin.collection('attachments').create(form);
  const url = `${pb.url}/api/files/attachments/${att.id}/${att.file}`;
  expect((await fetch(url)).status).toBe(404);
  const tokS = await clients.S.files.getToken();
  expect((await fetch(`${url}?token=${tokS}`)).status).toBe(404);
  const tokH = await clients.H.files.getToken();
  expect((await fetch(`${url}?token=${tokH}`)).status).toBe(200);
});

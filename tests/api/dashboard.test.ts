import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import PocketBase from 'pocketbase';
import { createRequire } from 'node:module';
import { startPb } from './harness';

const dates = createRequire(import.meta.url)('../../server/pb_hooks/lib/dates.js') as {
  todayIST(ms: number): string;
  addDays(d: string, n: number): string;
  weekStart(d: string): string;
  isoWeek(d: string): string;
};

let pb: Awaited<ReturnType<typeof startPb>>;
const PW = 'Passw0rd-test';
const TODAY = dates.todayIST(Date.now());
const NEXT_MONDAY = dates.addDays(dates.weekStart(TODAY), 7); // its previous week is the current real week
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
const deptId: Record<string, string> = {};
const catId: Record<string, string> = {};
let areaId = '';

async function mkUser(key: string, dept: string, role: string, extra: Record<string, unknown> = {}) {
  const rec = await pb.admin.collection('users').create({
    email: `${key}@test.local`, username: key, name: `Name ${key}`, emp_code: `E-${key}`,
    password: PW, passwordConfirm: PW, department: deptId[dept], role, active: true, ...extra,
  });
  ids[key] = rec.id;
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(key, PW);
  clients[key] = c;
}

async function get(user: string, path: string, today = TODAY) {
  const res = await fetch(pb.url + path, { headers: { 'X-TT-Today': today, Authorization: clients[user].authStore.token } });
  const text = await res.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, body };
}

async function mkTask(owner: string, category: string, title: string) {
  const res = await fetch(pb.url + '/api/tt/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-TT-Today': TODAY, Authorization: clients.ADM.authStore.token },
    body: JSON.stringify({
      title, category: catId[category], area: areaId, owner: ids[owner], source: 'review', priority: 'P2',
      target: dates.addDays(TODAY, 7), doneMeans: 'Gearbox running with new bearing, vibration below 4 mm/s',
    }),
  });
  const json = await res.json();
  expect(res.status, JSON.stringify(json)).toBe(200);
  return json.task as Record<string, any>;
}

beforeAll(async () => {
  pb = await startPb();
  for (const x of await pb.admin.collection('departments').getFullList()) deptId[x.name] = x.id;
  for (const x of await pb.admin.collection('categories').getFullList()) catId[x.name] = x.id;
  areaId = (await pb.admin.collection('areas').getFirstListItem('name="General"')).id;
  await mkUser('ADM', 'Maintenance', 'admin');
  await mkUser('HOD', 'Maintenance', 'hod');
  await mkUser('HODM', 'Maintenance', 'hod', { manpower_access: true });
  await mkUser('HODS', 'Stores', 'hod');
  await mkUser('OW', 'Maintenance', 'user', { manpower_access: true });
  await mkUser('OWS', 'Stores', 'user');
  await mkTask('OW', 'Corrective action', 'Replace bearing on line 2 gearbox');
  const late = await mkTask('OW', 'Corrective action', 'Overhaul coolant pump on line 4');
  await mkTask('OW', 'Manpower', 'Hire two fitters for night shift');
  await mkTask('OWS', 'Corrective action', 'Count spare bearings in store');
  await pb.admin.collection('tasks').update(late.id, { original_target: dates.addDays(TODAY, -5) });
}, 60_000);
afterAll(async () => { await pb?.stop(); });

describe('GET /api/tt/dashboard access', () => {
  test('plain users and anonymous callers are refused', async () => {
    expect((await get('OW', '/api/tt/dashboard')).status).toBe(403);
    expect((await fetch(pb.url + '/api/tt/dashboard')).status).toBe(401);
  });

  test('HOD sees own department only; another department is 403', async () => {
    const own = await get('HOD', '/api/tt/dashboard');
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.departments).toEqual([deptId.Maintenance]);
    expect((await get('HOD', `/api/tt/dashboard?departments=${deptId.Stores}`)).status).toBe(403);
    expect((await get('HOD', `/api/tt/dashboard?departments=${deptId.Maintenance},${deptId.Stores}`)).status).toBe(403);
    expect((await get('HOD', `/api/tt/dashboard?departments=${deptId.Maintenance}`)).status).toBe(200);
  });

  test('admin can pick any departments (none = all)', async () => {
    const one = await get('ADM', `/api/tt/dashboard?departments=${deptId.Stores}`);
    expect(one.body.headline.open.value).toBe(1);
    const both = await get('ADM', `/api/tt/dashboard?departments=${deptId.Maintenance},${deptId.Stores}`);
    expect(both.body.headline.open.value).toBe(4);
    expect((await get('ADM', '/api/tt/dashboard')).body.headline.open.value).toBe(4);
  });
});

describe('panels and Manpower filtering', () => {
  test('Manpower tasks are counted only for admin and manpower-access callers', async () => {
    expect((await get('HOD', '/api/tt/dashboard')).body.headline.open.value).toBe(2);
    expect((await get('HODM', '/api/tt/dashboard')).body.headline.open.value).toBe(3);
    const adm = (await get('ADM', `/api/tt/dashboard?departments=${deptId.Maintenance}`)).body;
    expect(adm.headline.open.value).toBe(3);
    const plain = (await get('HOD', '/api/tt/dashboard')).body;
    expect(plain.byCategory.map((c: any) => c.category)).toEqual(['Corrective action']);
    expect(adm.byCategory.map((c: any) => c.category).sort()).toEqual(['Corrective action', 'Manpower']);
    expect(JSON.stringify(plain)).not.toContain('Hire two fitters');
  });

  test('oldest overdue lists titles only and the headline counts overdue from the original target', async () => {
    const d = (await get('HOD', '/api/tt/dashboard')).body;
    expect(d.headline.overdue).toMatchObject({ count: 1, pct: 50 });
    expect(d.oldestOverdue).toHaveLength(1);
    expect(Object.keys(d.oldestOverdue[0]).sort()).toEqual(['code', 'days', 'id', 'owner', 'ownerName', 'priority', 'title']);
    expect(d.oldestOverdue[0]).toMatchObject({ title: 'Overhaul coolant pump on line 4', days: 5 });
    expect(d.loadByPerson[0]).toMatchObject({ owner: ids.OW, total: 2 });
    expect(d.openedClosed12w).toHaveLength(12);
    expect(d.overduePct12w).toHaveLength(12);
    expect(d.target).toBe(80);
  });
});

describe('weekly snapshot', () => {
  const run = (today: string, user?: string) => fetch(pb.url + `/api/tt/admin/run-weekly?today=${today}`, {
    method: 'POST',
    headers: { Authorization: user ? clients[user].authStore.token : pb.admin.authStore.token },
  });

  test('superuser only', async () => {
    expect((await run(NEXT_MONDAY, 'ADM')).status).toBeGreaterThanOrEqual(400);
    expect((await fetch(pb.url + `/api/tt/admin/run-weekly?today=${NEXT_MONDAY}`, { method: 'POST' })).status).toBeGreaterThanOrEqual(400);
    expect((await pb.admin.collection('weekly_snapshots').getFullList()).length).toBe(0);
    expect((await run('nope')).status).toBe(400);
  });

  test('writes the finished week once per week, rerun updates', async () => {
    const week = dates.isoWeek(TODAY);
    const r1 = await run(NEXT_MONDAY);
    expect(r1.status).toBe(200);
    expect((await r1.json()).week).toBe(week);
    const rows = await pb.admin.collection('weekly_snapshots').getFullList();
    expect(rows).toHaveLength(1);
    const dm = rows[0].data.departments[deptId.Maintenance];
    expect(dm.n).toMatchObject({ open: 2, overdue: 1, opened: 2 });
    expect(dm.r).toMatchObject({ open: 1, opened: 1 });
    await pb.admin.collection('tasks').update((await pb.admin.collection('tasks').getFirstListItem('title ~ "Replace bearing"')).id, { status: 'in_progress' });
    expect((await run(NEXT_MONDAY)).status).toBe(200);
    expect(await pb.admin.collection('weekly_snapshots').getFullList()).toHaveLength(1);
  });

  test('last-week change values come from the snapshot, restricted part stripped for callers without access', async () => {
    const plain = (await get('HOD', '/api/tt/dashboard', NEXT_MONDAY)).body;
    expect(plain.headline.open.prev).toBe(2);
    expect(plain.headline.overdue.prevPct).toBe(50);
    expect(plain.headline.opened.prev).toBe(2);
    const priv = (await get('HODM', '/api/tt/dashboard', NEXT_MONDAY)).body;
    expect(priv.headline.open.prev).toBe(3);
    const row = priv.openedClosed12w[10]; // the week the snapshot covers
    expect(row.week).toBe(dates.isoWeek(TODAY));
    expect(row.opened).toBe(3);
    expect(plain.openedClosed12w[10].opened).toBe(2);
  });
});

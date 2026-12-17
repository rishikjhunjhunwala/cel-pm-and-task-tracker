// Final whole-branch review fixes: minutes privacy, commitments on review / reassign, edit,
// reopen, reactivate, auth gates, no self-service reset, leaver done tasks, done updates.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import PocketBase from 'pocketbase';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
const PW = 'Passw0rd-test';
const TODAY = '2026-12-16';
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
const dept: Record<string, string> = {};
const cat: Record<string, string> = {};
let area = '';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function mk(key: string, d: string, role: string, extra: Record<string, unknown> = {}) {
  const r = await pb.admin.collection('users').create({
    email: `${key.toLowerCase()}@t.local`, username: key.toLowerCase(), name: key, emp_code: 'E' + key,
    password: PW, passwordConfirm: PW, department: dept[d], role, active: true, ...extra,
  });
  ids[key] = r.id;
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(key.toLowerCase(), PW);
  clients[key] = c;
}

type Res = { status: number; body: any };
async function api(u: string | null, m: string, p: string, b?: unknown, today = TODAY): Promise<Res> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-TT-Today': today };
  if (u) headers.Authorization = clients[u].authStore.token;
  const r = await fetch(pb.url + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const t = await r.text();
  let j: any;
  try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j };
}
const post = (u: string | null, p: string, b: unknown = {}, today = TODAY) => api(u, 'POST', p, b, today);
const get = (u: string, p: string, today = TODAY) => api(u, 'GET', p, undefined, today);

async function mkTask(by: string, owner: string, extra: Record<string, unknown> = {}, today = TODAY) {
  const r = await post(by, '/api/tt/tasks', {
    title: 'Pump overhaul on line 1', category: cat['Corrective action'], area, owner: ids[owner], source: 'self',
    priority: 'P2', target: '2026-12-28', doneMeans: 'Pump running with no leak for one shift', ...extra,
  }, today);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task as Record<string, any>;
}
const update = (u: string, taskId: string, extra: Record<string, unknown> = {}, today = TODAY) =>
  post(u, `/api/tt/tasks/${taskId}/update`, {
    latestUpdate: 'Stripped pump and checked impeller wear', nextAction: 'Order impeller and seal kit from vendor',
    nextActionDate: '2026-12-17', ...extra,
  }, today);
async function attach(user: string, taskId: string) {
  const form = new FormData();
  form.append('task', taskId);
  form.append('uploaded_by', ids[user]);
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'evidence.png');
  return clients[user].collection('attachments').create(form);
}
const nas = (taskId: string) => pb.admin.collection('next_actions').getFullList({ filter: `task="${taskId}"`, sort: 'created' });
const events = (taskId: string, type: string) =>
  pb.admin.collection('task_events').getFullList({ filter: `task="${taskId}" && type="${type}"`, sort: 'created' });
const d = (v: string) => (v || '').slice(0, 10);

beforeAll(async () => {
  pb = await startPb();
  for (const x of await pb.admin.collection('departments').getFullList()) dept[x.name] = x.id;
  for (const x of await pb.admin.collection('categories').getFullList()) cat[x.name] = x.id;
  area = (await pb.admin.collection('areas').getFirstListItem('name="General"')).id;
  await mk('ADM', 'Maintenance', 'admin');
  await mk('ADM2', 'Maintenance', 'admin');
  await mk('AS', 'Maintenance', 'user');
  await mk('OW', 'Maintenance', 'user');
  await mk('OW2', 'Maintenance', 'user');
  await mk('SU', 'Purchase', 'user');
  await mk('HODS', 'Stores', 'hod');
  await mk('HODQ', 'Quality', 'hod');
  await mk('HODH', 'HR', 'hod', { manpower_access: true });
  await mk('HR1', 'HR', 'user', { manpower_access: true });
}, 120_000);
afterAll(async () => { await pb?.stop(); });

describe('#1 minutes leave out restricted entries for callers without manpower access', () => {
  let rid = '';
  beforeAll(async () => {
    const mp = await mkTask('ADM', 'HR1', { title: 'Electrician recruitment 2 nos', category: cat.Manpower, doneMeans: 'Two electricians joined and inducted' });
    const ca = await mkTask('ADM', 'OW', { title: 'Store rack inspection' });
    const rv = await post('ADM', '/api/tt/reviews', { filters: {}, present: [ids.HODS, ids.HODH, ids.HR1, ids.OW] });
    rid = rv.body.review.id;
    expect((await post('ADM', `/api/tt/reviews/${rid}/entry`, { taskId: mp.id, remark: 'Candidate X salary too high' })).status).toBe(200);
    expect((await post('ADM', `/api/tt/reviews/${rid}/entry`, { taskId: ca.id, remark: 'Check rack 4 welds first' })).status).toBe(200);
    expect((await post('ADM', `/api/tt/reviews/${rid}/close`, {})).status).toBe(200);
  });

  test('the raw collection no longer serves the summary to an HOD', async () => {
    const rec = await clients.HODS.collection('reviews').getOne(rid);
    expect(rec.summary).toBeUndefined();
    expect(JSON.stringify(rec)).not.toContain('Electrician');
  });

  test('present HOD without access gets minutes without the restricted entry', async () => {
    const r = await get('HODS', `/api/tt/reviews/${rid}`);
    expect(r.status).toBe(200);
    const s = JSON.stringify(r.body);
    expect(s).not.toContain('Electrician');
    expect(s).not.toContain('salary');
    expect(r.body.review.summary.events.map((e: any) => e.title)).toEqual(['Store rack inspection']);
    expect(r.body.review.summary.counts).toMatchObject({ tasks: 1, remarks: 1 });
    const list = await get('HODS', '/api/tt/reviews?from=2026-12-01');
    expect(list.status).toBe(200);
    expect(list.body.reviews.map((x: any) => x.id)).toContain(rid);
    expect(JSON.stringify(list.body)).not.toContain('Electrician');
  });

  test('admin and a manpower-access HOD see the restricted entry', async () => {
    for (const u of ['ADM', 'HODH']) {
      const r = await get(u, `/api/tt/reviews/${rid}`);
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).toContain('Electrician recruitment 2 nos');
      expect(r.body.review.summary.counts.tasks).toBe(2);
    }
  });

  test('an HOD who was not there cannot open the minutes', async () => {
    expect((await get('HODQ', `/api/tt/reviews/${rid}`)).status).toBe(404);
    const list = await get('HODQ', '/api/tt/reviews?from=2026-12-01');
    expect(list.body.reviews.map((x: any) => x.id)).not.toContain(rid);
  });
});

describe('#2 a missed commitment is asked, not silently replaced', () => {
  test('review entry after the due date needs kept / not kept and records it', async () => {
    const t = await mkTask('ADM', 'OW');
    expect((await update('OW', t.id)).status).toBe(200); // due 17-Dec
    const rv = await post('ADM', '/api/tt/reviews', { filters: {}, present: [ids.OW] }, '2026-12-20');
    const rid = rv.body.review.id;
    const entry = { taskId: t.id, nextAction: 'Raise PR for impeller today', nextActionDate: '2026-12-21' };
    const no = await post('ADM', `/api/tt/reviews/${rid}/entry`, entry, '2026-12-20');
    expect(no.status).toBe(400);
    expect(no.body.errors[0].field).toBe('commitment');
    const ok = await post('ADM', `/api/tt/reviews/${rid}/entry`, { ...entry, commitment: 'not_kept' }, '2026-12-20');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const rows = await nas(t.id);
    expect(rows.map((n) => [d(n.due), n.outcome])).toEqual([['2026-12-17', 'not_kept'], ['2026-12-21', 'pending']]);
    const ev = await events(t.id, 'commitment');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ source: 'review', review: rid });
    expect(ev[0].data.outcome).toBe('not_kept');
    expect((await post('ADM', `/api/tt/reviews/${rid}/close`, {}, '2026-12-20')).status).toBe(200);
  });

  test('review entry before the due date still replaces the pending next action', async () => {
    const t = await mkTask('ADM', 'OW');
    expect((await update('OW', t.id, { nextActionDate: '2026-12-20' })).status).toBe(200);
    const rv = await post('ADM', '/api/tt/reviews', { filters: {}, present: [ids.OW] });
    const rid = rv.body.review.id;
    const ok = await post('ADM', `/api/tt/reviews/${rid}/entry`, { taskId: t.id, nextAction: 'Raise PR for impeller today', nextActionDate: '2026-12-18' });
    expect(ok.status).toBe(200);
    expect((await nas(t.id)).map((n) => n.outcome)).toEqual(['replaced', 'pending']);
    await post('ADM', `/api/tt/reviews/${rid}/close`, {});
  });

  test('reassign marks an overdue pending next action not kept, a future one replaced', async () => {
    const a = await mkTask('AS', 'OW');
    expect((await update('OW', a.id)).status).toBe(200); // due 17-Dec
    expect((await post('AS', `/api/tt/tasks/${a.id}/reassign`, { ownerId: ids.OW2, reason: 'OW on leave' }, '2026-12-19')).status).toBe(200);
    expect((await nas(a.id)).map((n) => n.outcome)).toEqual(['not_kept']);
    const ev = await events(a.id, 'commitment');
    expect(ev).toHaveLength(1);
    expect(ev[0].data.outcome).toBe('not_kept');

    const b = await mkTask('AS', 'OW');
    expect((await update('OW', b.id)).status).toBe(200);
    expect((await post('AS', `/api/tt/tasks/${b.id}/reassign`, { ownerId: ids.OW2, reason: 'OW on leave' })).status).toBe(200);
    expect((await nas(b.id)).map((n) => n.outcome)).toEqual(['replaced']);
  });
});

describe('#4 assigner edits title, done means, priority, support and tags', () => {
  test('assigner edit logs old -> new; owner cannot; validation as on create', async () => {
    const t = await mkTask('AS', 'OW');
    const own = await post('OW', `/api/tt/tasks/${t.id}/edit`, { title: 'Owner renames it' });
    expect(own.status).toBe(403);
    const blank = await post('AS', `/api/tt/tasks/${t.id}/edit`, { title: '  ' });
    expect(blank.status).toBe(400);
    expect(blank.body.errors[0].field).toBe('title');
    const badPri = await post('AS', `/api/tt/tasks/${t.id}/edit`, { priority: 'P9' });
    expect(badPri.status).toBe(400);
    const r = await post('AS', `/api/tt/tasks/${t.id}/edit`, {
      title: 'Pump overhaul on line 1 (both pumps)', doneMeans: 'Both pumps running with no leak for one shift',
      priority: 'P1', support: [ids.SU], tags: ['pump', 'PR-1234'],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task).toMatchObject({
      title: 'Pump overhaul on line 1 (both pumps)', done_means: 'Both pumps running with no leak for one shift',
      priority: 'P1', support: [ids.SU], tags: ['pump', 'PR-1234'],
    });
    const ev = await events(t.id, 'edit');
    expect(ev).toHaveLength(1);
    expect(ev[0].source).toBe('assigner');
    expect(ev[0].data.changes.priority).toEqual({ from: 'P2', to: 'P1' });
    expect(ev[0].data.changes.title.from).toBe('Pump overhaul on line 1');
    expect(Object.keys(ev[0].data.changes).sort()).toEqual(['doneMeans', 'priority', 'support', 'tags', 'title']);
    const same = await post('AS', `/api/tt/tasks/${t.id}/edit`, { priority: 'P1' });
    expect(same.status).toBe(400);
    expect((await post('ADM', `/api/tt/tasks/${t.id}/edit`, { priority: 'P3' })).status).toBe(200);
  });

  test('support on a Manpower task needs Manpower access', async () => {
    const t = await mkTask('ADM', 'HR1', { category: cat.Manpower, title: 'Fitter recruitment' });
    const r = await post('ADM', `/api/tt/tasks/${t.id}/edit`, { support: [ids.SU] });
    expect(r.status).toBe(400);
    expect(r.body.errors[0].field).toBe('support');
  });
});

describe('#9 reopen a closed task', () => {
  test('assigner reopens with a reason; owner cannot; dropped stays dropped', async () => {
    const t = await mkTask('AS', 'OW');
    await attach('OW', t.id);
    expect((await update('OW', t.id, { status: 'done', nextAction: 'Await verification by the assigner' })).status).toBe(200);
    expect((await post('AS', `/api/tt/tasks/${t.id}/close`, {})).status).toBe(200);
    expect((await post('OW', `/api/tt/tasks/${t.id}/reopen`, { reason: 'Leak again' })).status).toBe(403);
    const noReason = await post('AS', `/api/tt/tasks/${t.id}/reopen`, {});
    expect(noReason.status).toBe(400);
    expect(noReason.body.errors[0].field).toBe('reason');
    const r = await post('AS', `/api/tt/tasks/${t.id}/reopen`, { reason: 'Leak again after one day' }, '2026-12-18');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task).toMatchObject({ status: 'in_progress', closed_at: '', verified_by: '' });
    const ev = await events(t.id, 'status');
    expect(ev[ev.length - 1].data).toMatchObject({ from: 'closed', to: 'in_progress', reason: 'Leak again after one day' });
    expect((await post('AS', `/api/tt/tasks/${t.id}/reopen`, { reason: 'x again' })).status).toBe(403); // not closed

    const dropped = await mkTask('AS', 'OW');
    expect((await post('AS', `/api/tt/tasks/${dropped.id}/drop`, { reason: 'Duplicate of another task' })).status).toBe(200);
    expect((await post('ADM', `/api/tt/tasks/${dropped.id}/reopen`, { reason: 'Need it' })).status).toBe(403);
  });
});

describe('#16 a done update creates no pending commitment', () => {
  test('verification delay does not count as not kept; send-back asks for a fresh update', async () => {
    const t = await mkTask('AS', 'OW');
    expect((await update('OW', t.id)).status).toBe(200); // pending, due 17-Dec
    await attach('OW', t.id);
    const done = await update('OW', t.id, { status: 'done', nextAction: 'Await verification by the assigner', nextActionDate: '2026-12-17', commitment: 'kept' }, '2026-12-17');
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.task.next_action).toBe('Await verification by the assigner');
    expect((await nas(t.id)).map((n) => n.outcome)).toEqual(['kept']); // nothing pending while done
    // assigner sends it back a week later: nothing was left pending to count as not kept
    const back = await post('AS', `/api/tt/tasks/${t.id}/send-back`, { remark: 'Still leaking' }, '2026-12-24');
    expect(back.status).toBe(200);
    expect(d(back.body.task.next_action_date)).toBe('2026-12-24'); // update due now
    expect((await nas(t.id)).map((n) => n.outcome)).toEqual(['kept']);
    const again = await update('OW', t.id, { nextActionDate: '2026-12-26' }, '2026-12-24');
    expect(again.status, JSON.stringify(again.body)).toBe(200); // no commitment mark needed
    expect((await nas(t.id)).map((n) => n.outcome)).toEqual(['kept', 'pending']);
  });
});

describe('#15 #10 leavers', () => {
  test('deactivating an assigner moves their done tasks to the admin; reactivate restores the account only', async () => {
    await mk('LV', 'Maintenance', 'user');
    const t = await mkTask('LV', 'OW');
    await attach('OW', t.id);
    expect((await update('OW', t.id, { status: 'done', nextAction: 'Await verification by the assigner' })).status).toBe(200);
    const owned = await mkTask('AS', 'LV');
    const r = await post('ADM', `/api/tt/users/${ids.LV}/deactivate`);
    expect(r.status).toBe(200);
    expect(r.body.reassignedAssigner).toBe(1);
    expect((await pb.admin.collection('tasks').getOne(t.id)).assigner).toBe(ids.ADM);

    expect((await post('AS', `/api/tt/users/${ids.LV}/reactivate`)).status).toBe(403);
    const re = await post('ADM', `/api/tt/users/${ids.LV}/reactivate`);
    expect(re.status).toBe(200);
    expect((await pb.admin.collection('users').getOne(ids.LV)).active).toBe(true);
    expect((await pb.admin.collection('tasks').getOne(owned.id)).owner).toBe(''); // tasks not restored
  });
});

describe('#11 no self-service password reset', () => {
  test('request and confirm are refused for users', async () => {
    const req = await post(null, '/api/collections/users/request-password-reset', { email: 'ow@t.local' });
    expect(req.status, JSON.stringify(req.body)).toBe(403);
    expect(JSON.stringify(req.body)).toContain('Contact the admin.');
    const conf = await post(null, '/api/collections/users/confirm-password-reset', { token: 'x', password: 'abcdefgh1', passwordConfirm: 'abcdefgh1' });
    expect(conf.status, JSON.stringify(conf.body)).toBe(403);
  });
});

describe('#7 locked / inactive / expired tokens are refused', () => {
  test('locked admin cannot change settings, departments or presets and lists no users', async () => {
    await pb.admin.collection('users').update(ids.ADM2, { locked: true });
    const s = (await pb.admin.collection('settings').getFullList())[0];
    await expect(clients.ADM2.collection('settings').update(s.id, { load_warning: 3 })).rejects.toBeTruthy();
    expect((await pb.admin.collection('settings').getOne(s.id)).load_warning).toBe(10);
    await expect(clients.ADM2.collection('departments').update(dept.HR, { name: 'People' })).rejects.toBeTruthy();
    expect((await clients.ADM2.collection('users').getList(1, 50)).items).toHaveLength(0);
    await expect(clients.ADM2.collection('users').getOne(ids.ADM)).rejects.toBeTruthy();
  });

  test('locked, inactive and expired-temp users cannot refresh their token', async () => {
    const st = (e: any) => e?.status;
    expect(await clients.ADM2.collection('users').authRefresh().then(() => 200, st)).toBe(403);
    await mk('IN', 'Maintenance', 'user');
    await pb.admin.collection('users').update(ids.IN, { active: false });
    expect(await clients.IN.collection('users').authRefresh().then(() => 200, st)).toBe(403);
    const future = new Date(Date.now() + 3600_000).toISOString().replace('T', ' ');
    await mk('MC', 'Maintenance', 'user', { must_change_password: true, temp_password_expires: future });
    expect(await clients.MC.collection('users').authRefresh().then(() => 200, st)).toBe(200); // still valid
    const past = new Date(Date.now() - 3600_000).toISOString().replace('T', ' ');
    await pb.admin.collection('users').update(ids.MC, { temp_password_expires: past });
    expect(await clients.MC.collection('users').authRefresh().then(() => 200, st)).toBe(403);
    expect(await clients.OW.collection('users').authRefresh().then(() => 200, st)).toBe(200);
  });

  test('must-change users see no user list', async () => {
    const future = new Date(Date.now() + 3600_000).toISOString().replace('T', ' ');
    await mk('MC2', 'Maintenance', 'user', { must_change_password: true, temp_password_expires: future });
    expect((await clients.MC2.collection('users').getList(1, 50)).items).toHaveLength(0);
  });
});

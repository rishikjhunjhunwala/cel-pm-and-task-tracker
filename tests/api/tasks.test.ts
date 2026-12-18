import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import PocketBase from 'pocketbase';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
const PW = 'Passw0rd-test';
const TODAY = '2026-12-16';
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
const deptId: Record<string, string> = {};
const catId: Record<string, string> = {};
let areaId = '';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function mkUser(key: string, dept: string, role: string, extra: Record<string, unknown> = {}) {
  const rec = await pb.admin.collection('users').create({
    email: `${key}@test.local`, username: key, name: key, emp_code: `E-${key}`,
    password: PW, passwordConfirm: PW, department: deptId[dept], role, active: true, ...extra,
  });
  ids[key] = rec.id;
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(key, PW);
  clients[key] = c;
}

type Res = { status: number; body: any };
async function api(user: string | null, method: string, path: string, body?: unknown, today = TODAY): Promise<Res> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-TT-Today': today };
  if (user) headers.Authorization = clients[user].authStore.token;
  const res = await fetch(pb.url + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const post = (user: string | null, path: string, body: unknown = {}, today = TODAY) =>
  api(user, 'POST', path, body, today);

function newTaskInput(extra: Record<string, unknown> = {}) {
  return {
    title: 'Replace bearing on line 2 gearbox',
    category: catId['Breakdown / RCA'],
    area: areaId,
    owner: ids.OW,
    support: [ids.SU],
    source: 'review',
    priority: 'P2',
    target: '2026-12-23',
    doneMeans: 'Gearbox running with new bearing, vibration below 4 mm/s',
    tags: ['gearbox'],
    ...extra,
  };
}

async function createTask(extra: Record<string, unknown> = {}, by = 'AS', today = TODAY) {
  const r = await post(by, '/api/tt/tasks', newTaskInput(extra), today);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task as Record<string, any>;
}

const goodUpdate = (extra: Record<string, unknown> = {}) => ({
  latestUpdate: 'Bearing ordered from stores, received at site today',
  nextAction: 'Fit the new bearing and run trial for two hours',
  nextActionDate: '2026-12-18',
  status: 'in_progress',
  ...extra,
});

const d = (v: string) => (v || '').slice(0, 10);
const getTask = (id: string) => pb.admin.collection('tasks').getOne(id);
const events = (taskId: string, type?: string) =>
  pb.admin.collection('task_events').getFullList({
    filter: `task="${taskId}"` + (type ? ` && type="${type}"` : ''), sort: 'created',
  });
const nextActions = (taskId: string) =>
  pb.admin.collection('next_actions').getFullList({ filter: `task="${taskId}"`, sort: 'created' });

async function attach(user: string, taskId: string, uploadedBy = ids[user]) {
  const form = new FormData();
  form.append('task', taskId);
  form.append('uploaded_by', uploadedBy);
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'evidence.png');
  return clients[user].collection('attachments').create(form);
}

beforeAll(async () => {
  pb = await startPb();
  for (const x of await pb.admin.collection('departments').getFullList()) deptId[x.name] = x.id;
  for (const x of await pb.admin.collection('categories').getFullList()) catId[x.name] = x.id;
  areaId = (await pb.admin.collection('areas').getFirstListItem('name="General"')).id;
  const spec: [string, string, string][] = [
    ['admin1', 'Maintenance', 'admin'],
    ['AS', 'Maintenance', 'user'], // assigner
    ['OW', 'Maintenance', 'user'], // owner
    ['SU', 'Purchase', 'user'], // support
    ['X', 'Stores', 'user'], // outsider
    ['OL', 'Maintenance', 'user'], // loaded owner
  ];
  for (const [k, dept, role] of spec) await mkUser(k, dept, role);
  await mkUser('H', 'HR', 'user', { manpower_access: true }); // manpower assigner/owner
  await mkUser('H2', 'HR', 'user', { manpower_access: true });
});
afterAll(async () => {
  await pb?.stop();
});

describe('create', () => {
  test('target +15 days is refused with a field error', async () => {
    const r = await post('AS', '/api/tt/tasks', newTaskInput({ target: '2026-12-31' }));
    expect(r.status).toBe(400);
    expect(r.body.errors).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'target' })]));
  });

  test('admin can create and assign to anyone, in any department and in Manpower', async () => {
    for (const owner of ['OW', 'SU', 'X', 'H', 'admin1']) {
      const t = await createTask({ owner: ids[owner], support: [] }, 'admin1');
      expect(t.assigner).toBe(ids.admin1);
      expect(t.owner).toBe(ids[owner]);
    }
    const mp = await createTask({ category: catId.Manpower, owner: ids.H, support: [ids.H2] }, 'admin1');
    expect(mp.owner).toBe(ids.H);
  });

  test('unauthenticated create is refused', async () => {
    const r = await post(null, '/api/tt/tasks', newTaskInput());
    expect(r.status).toBe(401);
  });

  test('create assigns a sequential code, copies the target, writes an event and ranks', async () => {
    const a = await createTask({ target: '2026-12-30' });
    expect(a.code).toMatch(/^T-\d{4}$/);
    expect(d(a.original_target)).toBe('2026-12-30');
    expect(d(a.current_target)).toBe('2026-12-30');
    expect(a.status).toBe('open');
    expect(d(a.status_since)).toBe(TODAY);
    expect(a.assigner).toBe(ids.AS);
    expect(a.owner_department).toBe(deptId.Maintenance);
    expect(a.target_changes).toBe(0);
    expect(a.rank).toBeGreaterThan(0);
    expect(a.loadWarning).toBeUndefined();
    const b = await createTask();
    expect(Number(b.code.slice(2))).toBe(Number(a.code.slice(2)) + 1);
    const ev = await events(a.id, 'created');
    expect(ev.length).toBe(1);
    expect(ev[0].actor).toBe(ids.AS);
  });

  test('owner with 11 open tasks → loadWarning', async () => {
    for (let i = 1; i <= 11; i++) {
      const target = i <= 2 ? '2026-12-10 00:00:00.000Z' : '2026-12-28 00:00:00.000Z';
      await pb.admin.collection('tasks').create({
        code: `S-${String(i).padStart(4, '0')}`, title: `seed ${i}`, category: catId['Improvement'],
        area: areaId, owner: ids.OL, owner_department: deptId.Maintenance, assigner: ids.AS,
        source: 'review', priority: 'P3', done_means: 'seeded', original_target: target,
        current_target: target, status: 'open',
      });
    }
    const r = await post('AS', '/api/tt/tasks', newTaskInput({ owner: ids.OL, support: [] }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.loadWarning).toEqual({ open: 11, active: 5, overdue: 2 });
    // ranks refreshed for every open task of that owner
    const ranks = (await pb.admin.collection('tasks').getFullList({ filter: `owner="${ids.OL}"` }))
      .map((t) => t.rank).sort((x, y) => x - y);
    expect(ranks).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
});

describe('update', () => {
  test('vague text is refused', async () => {
    const t = await createTask();
    const r = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate({ latestUpdate: 'in progress' }));
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toContain('latestUpdate');
  });

  test('due commitment must be marked; kept is recorded', async () => {
    const t = await createTask();
    const r1 = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate());
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body.task.latest_update_source).toBe('owner');
    expect(r1.body.task.next_action_source).toBe('owner');
    expect(d(r1.body.task.last_updated)).toBe(TODAY);
    expect(d(r1.body.task.next_action_date)).toBe('2026-12-18');

    const later = goodUpdate({ nextActionDate: '2026-12-20', latestUpdate: 'Bearing fitted, trial run completed for two hours' });
    const r2 = await post('OW', `/api/tt/tasks/${t.id}/update`, later, '2026-12-18');
    expect(r2.status).toBe(400);
    expect(r2.body.errors.map((e: any) => e.field)).toContain('commitment');

    const r3 = await post('OW', `/api/tt/tasks/${t.id}/update`, { ...later, commitment: 'kept' }, '2026-12-18');
    expect(r3.status, JSON.stringify(r3.body)).toBe(200);
    const nas = await nextActions(t.id);
    expect(nas.length).toBe(2);
    expect(nas[0].outcome).toBe('kept');
    expect(d(nas[0].marked_on)).toBe('2026-12-18');
    expect(nas[1].outcome).toBe('pending');
    expect(d(nas[1].due)).toBe('2026-12-20');
    expect(nas[1].source).toBe('owner');
    expect((await events(t.id, 'commitment')).length).toBe(1);
    expect((await events(t.id, 'update')).length).toBe(2);
  });

  test('a next action superseded before its date is marked replaced', async () => {
    const t = await createTask();
    expect((await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate())).status).toBe(200);
    const r = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate({ nextActionDate: '2026-12-19' }), '2026-12-17');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const nas = await nextActions(t.id);
    expect(nas.map((n) => n.outcome)).toEqual(['replaced', 'pending']);
    expect((await events(t.id, 'commitment')).length).toBe(0);
  });

  test('support may update; support setting done → 403; outsider → 404', async () => {
    const t = await createTask();
    const r = await post('SU', `/api/tt/tasks/${t.id}/update`, goodUpdate());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const done = await post('SU', `/api/tt/tasks/${t.id}/update`, goodUpdate({ status: 'done' }));
    expect(done.status).toBe(403);
    const assigner = await post('AS', `/api/tt/tasks/${t.id}/update`, goodUpdate());
    expect(assigner.status).toBe(403);
    const outsider = await post('X', `/api/tt/tasks/${t.id}/update`, goodUpdate());
    expect(outsider.status).toBe(404);
  });

  test('every status change sets status_since to today', async () => {
    const t = await createTask();
    const u = `/api/tt/tasks/${t.id}/update`;
    let r = await post('OW', u, goodUpdate({ status: 'waiting', waitingOn: 'Stores to issue bearing' }), '2026-12-17');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.status).toBe('waiting');
    expect(d(r.body.task.status_since)).toBe('2026-12-17');
    r = await post('OW', u, goodUpdate({ status: 'waiting', waitingOn: 'Stores to issue bearing', nextActionDate: '2026-12-19', commitment: 'kept' }), '2026-12-18');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(d(r.body.task.status_since)).toBe('2026-12-17');
    r = await post('OW', u, goodUpdate({ status: 'in_progress', nextActionDate: '2026-12-21', commitment: 'not_kept' }), '2026-12-19');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.status).toBe('in_progress');
    expect(r.body.task.waiting_on).toBe('');
    expect(d(r.body.task.status_since)).toBe('2026-12-19');
  });

  test('done without an attachment → 400; with one → 200', async () => {
    const t = await createTask();
    const r = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate({ status: 'done' }));
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toContain('evidence');
    await attach('OW', t.id);
    const ok = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate({ status: 'done' }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.task.status).toBe('done');
    expect(ok.body.task.rank).toBe(0);
  });
});

describe('attachments', () => {
  test('owner and support may upload; others and spoofed uploader may not', async () => {
    const t = await createTask();
    await expect(attach('OW', t.id)).resolves.toBeTruthy();
    await expect(attach('SU', t.id)).resolves.toBeTruthy();
    await expect(attach('AS', t.id)).rejects.toBeTruthy();
    await expect(attach('X', t.id)).rejects.toBeTruthy();
    await expect(attach('SU', t.id, ids.OW)).rejects.toBeTruthy();
  });
});

describe('target', () => {
  test('owner → 403, admin (not assigner) → 403, assigner +7 → event data', async () => {
    const t = await createTask();
    const body = { newTarget: '2026-12-30', remark: 'Spares delayed by vendor' };
    expect((await post('OW', `/api/tt/tasks/${t.id}/target`, body)).status).toBe(403);
    expect((await post('admin1', `/api/tt/tasks/${t.id}/target`, body)).status).toBe(403);
    const r = await post('AS', `/api/tt/tasks/${t.id}/target`, body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(d(r.body.task.current_target)).toBe('2026-12-30');
    expect(d(r.body.task.original_target)).toBe('2026-12-23');
    expect(r.body.task.target_changes).toBe(1);
    const ev = await events(t.id, 'target_change');
    expect(ev.length).toBe(1);
    expect(ev[0].source).toBe('assigner');
    expect(ev[0].data).toEqual({
      old: '2026-12-23', new: '2026-12-30', pushDays: 7, changeNo: 1, remark: 'Spares delayed by vendor',
    });
  });

  test('beyond the cap → 400; with reviewId → source review', async () => {
    const t = await createTask();
    const far = await post('AS', `/api/tt/tasks/${t.id}/target`, { newTarget: '2027-01-07', remark: 'x' });
    expect(far.status).toBe(400);
    expect(far.body.errors.map((e: any) => e.field)).toContain('newTarget');
    const review = await pb.admin.collection('reviews').create({ chair: ids.AS, started: '2026-12-16 10:00:00.000Z' });
    const others = await pb.admin.collection('reviews').create({ chair: ids.admin1, started: '2026-12-16 10:00:00.000Z' });
    const stranger = await post('AS', `/api/tt/tasks/${t.id}/target`, { newTarget: '2027-01-06', remark: 'x', reviewId: others.id });
    expect(stranger.status).toBe(403);
    expect(stranger.body.errors).toEqual([{ field: 'reviewId', msg: 'Not your review' }]);
    const r = await post('AS', `/api/tt/tasks/${t.id}/target`, { newTarget: '2027-01-06', remark: 'Agreed in review', reviewId: review.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const ev = await events(t.id, 'target_change');
    expect(ev[0].source).toBe('review');
    expect(ev[0].review).toBe(review.id);
    expect(ev[0].data).toMatchObject({ pushDays: 14, changeNo: 1 });
  });

  test('stale cap: next action valid against the old target is refused', async () => {
    const t = await createTask({ priority: 'P3', target: '2026-12-30' });
    const moved = await post('AS', `/api/tt/tasks/${t.id}/target`, { newTarget: '2026-12-20', remark: 'Needed earlier for shutdown' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const r = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate({ nextActionDate: '2026-12-25' }));
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toContain('nextActionDate');
  });
});

async function doneTask() {
  const t = await createTask();
  await attach('OW', t.id);
  const r = await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate({ status: 'done' }));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return t;
}

describe('assigner actions', () => {
  test('owner /close → 403; assigner closes a done task', async () => {
    const t = await doneTask();
    expect((await post('OW', `/api/tt/tasks/${t.id}/close`)).status).toBe(403);
    const r = await post('AS', `/api/tt/tasks/${t.id}/close`, {}, '2026-12-17');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.status).toBe('closed');
    expect(r.body.task.verified_by).toBe(ids.AS);
    expect(d(r.body.task.closed_at)).toBe('2026-12-17');
    expect(d(r.body.task.status_since)).toBe('2026-12-17');
    expect((await events(t.id, 'status')).length).toBe(1);
    // closing an open task is not allowed
    const open = await createTask();
    expect((await post('AS', `/api/tt/tasks/${open.id}/close`)).status).toBe(403);
  });

  test('admin sends a done task back to in progress', async () => {
    const t = await doneTask();
    const r = await post('admin1', `/api/tt/tasks/${t.id}/send-back`, { remark: 'Vibration still high' }, '2026-12-17');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.status).toBe('in_progress');
    expect(d(r.body.task.status_since)).toBe('2026-12-17');
    expect(r.body.task.rank).toBeGreaterThan(0);
  });

  test('drop needs a reason; assigner drops', async () => {
    const t = await createTask();
    expect((await post('OW', `/api/tt/tasks/${t.id}/drop`, { reason: 'Not needed' })).status).toBe(403);
    const noReason = await post('AS', `/api/tt/tasks/${t.id}/drop`, {});
    expect(noReason.status).toBe(400);
    expect(noReason.body.errors.map((e: any) => e.field)).toContain('reason');
    const r = await post('AS', `/api/tt/tasks/${t.id}/drop`, { reason: 'Gearbox replaced under AMC' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.status).toBe('dropped');
    expect(r.body.task.drop_reason).toBe('Gearbox replaced under AMC');
    expect(r.body.task.rank).toBe(0);
  });

  test('reassign sets owner and owner_department', async () => {
    const t = await createTask({ support: [] });
    expect((await post('OW', `/api/tt/tasks/${t.id}/reassign`, { ownerId: ids.SU, reason: 'x' })).status).toBe(403);
    expect((await post('AS', `/api/tt/tasks/${t.id}/reassign`, { ownerId: ids.SU })).status).toBe(400);
    const r = await post('AS', `/api/tt/tasks/${t.id}/reassign`, { ownerId: ids.SU, reason: 'Purchase to follow up PO' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.owner).toBe(ids.SU);
    expect(r.body.task.owner_department).toBe(deptId.Purchase);
    expect(r.body.task.rank).toBeGreaterThan(0);
    const ev = await events(t.id, 'reassign');
    expect(ev[0].data).toMatchObject({ from: ids.OW, to: ids.SU, reason: 'Purchase to follow up PO' });
  });

  test('remark and remind are assigner only', async () => {
    const t = await createTask();
    expect((await post('OW', `/api/tt/tasks/${t.id}/remark`, { remark: 'Discussed' })).status).toBe(403);
    expect((await post('admin1', `/api/tt/tasks/${t.id}/remark`, { remark: 'Discussed' })).status).toBe(403);
    expect((await post('AS', `/api/tt/tasks/${t.id}/remark`, {})).status).toBe(400);
    const r = await post('AS', `/api/tt/tasks/${t.id}/remark`, { remark: 'Discussed with owner, keep target' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await events(t.id, 'assigner_remark'))[0].data).toEqual({ remark: 'Discussed with owner, keep target' });

    expect((await post('OW', `/api/tt/tasks/${t.id}/remind`)).status).toBe(403);
    const m = await post('AS', `/api/tt/tasks/${t.id}/remind`);
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect((await events(t.id, 'reminder_sent')).length).toBe(1);
  });
});

describe('history', () => {
  test('events plus next actions, newest first, with task visibility', async () => {
    const t = await createTask();
    expect((await post('OW', `/api/tt/tasks/${t.id}/update`, goodUpdate())).status).toBe(200);
    const r = await api('OW', 'GET', `/api/tt/tasks/${t.id}/history`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.events.map((e: any) => e.type)).toEqual(['update', 'created']);
    expect(r.body.nextActions.length).toBe(1);
    expect(r.body.nextActions[0].outcome).toBe('pending');
    expect((await api('X', 'GET', `/api/tt/tasks/${t.id}/history`)).status).toBe(404);
    expect((await api('OW', 'GET', `/api/tt/tasks/nope/history`)).status).toBe(404);
    expect((await api(null, 'GET', `/api/tt/tasks/${t.id}/history`)).status).toBe(401);
  });
});

describe('review fixes', () => {
  const pendingOf = async (taskId: string) => (await nextActions(taskId)).filter((n) => n.outcome === 'pending');

  test('/update cannot drop or close, even on a self-assigned task', async () => {
    const t = await createTask({ owner: ids.AS, support: [] });
    const u = `/api/tt/tasks/${t.id}/update`;
    for (const status of ['dropped', 'closed', 'open']) {
      const r = await post('AS', u, goodUpdate({ status }));
      expect(r.status, status).toBe(400);
      expect(r.body.errors.map((e: any) => e.field)).toContain('status');
    }
    await attach('AS', t.id);
    expect((await post('AS', u, goodUpdate({ status: 'done' }))).status).toBe(200);
    // a done task cannot be updated (closing / sending back go through their own endpoints)
    for (const status of ['closed', 'in_progress', '']) {
      const r = await post('AS', u, goodUpdate({ status }));
      expect(r.status, status).toBe(400);
      expect(r.body.errors.map((e: any) => e.field)).toContain('status');
    }
    expect((await getTask(t.id)).status).toBe('done');
  });

  test('first update without a status moves Open to In progress', async () => {
    const t = await createTask();
    const { status: _s, ...noStatus } = goodUpdate();
    const r = await post('OW', `/api/tt/tasks/${t.id}/update`, noStatus, '2026-12-17');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.status).toBe('in_progress');
    expect(d(r.body.task.status_since)).toBe('2026-12-17');
  });

  test('next action owner is the task owner when support posts', async () => {
    const t = await createTask();
    expect((await post('SU', `/api/tt/tasks/${t.id}/update`, goodUpdate())).status).toBe(200);
    const nas = await nextActions(t.id);
    expect(nas[0].owner).toBe(ids.OW);
  });

  test('a done update leaves nothing pending; drop and reassign retire the pending next action', async () => {
    // Final review #16: a Done update creates no pending next action (verification delay is
    // not a missed commitment), so close and send-back find nothing pending.
    const closed = await doneTask();
    expect((await pendingOf(closed.id)).length).toBe(0);
    expect((await post('AS', `/api/tt/tasks/${closed.id}/close`, {}, '2026-12-17')).status).toBe(200);
    let nas = await nextActions(closed.id);
    expect(nas).toEqual([]);

    const sentBack = await doneTask();
    expect((await post('AS', `/api/tt/tasks/${sentBack.id}/send-back`)).status).toBe(200);
    expect((await pendingOf(sentBack.id)).length).toBe(0);

    const dropped = await createTask();
    expect((await post('OW', `/api/tt/tasks/${dropped.id}/update`, goodUpdate())).status).toBe(200);
    expect((await post('AS', `/api/tt/tasks/${dropped.id}/drop`, { reason: 'No longer needed' })).status).toBe(200);
    expect(await pendingOf(dropped.id)).toEqual([]);

    const moved = await createTask({ support: [] });
    expect((await post('OW', `/api/tt/tasks/${moved.id}/update`, goodUpdate())).status).toBe(200);
    expect((await post('AS', `/api/tt/tasks/${moved.id}/reassign`, { ownerId: ids.SU, reason: 'Purchase to follow up' })).status).toBe(200);
    nas = await nextActions(moved.id);
    expect(nas.map((n) => n.outcome)).toEqual(['replaced']);
  });

  test('restricted category: owner, support and new owner need manpower access', async () => {
    const mp = { category: catId['Manpower'], owner: ids.H, support: [] as string[] };
    let r = await post('H', '/api/tt/tasks', newTaskInput({ ...mp, owner: ids.OW }));
    expect(r.status).toBe(400);
    expect(r.body.errors).toEqual([{ field: 'owner', msg: 'No access to Manpower tasks' }]);
    r = await post('H', '/api/tt/tasks', newTaskInput({ ...mp, support: [ids.SU] }));
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toEqual(['support']);
    r = await post('AS', '/api/tt/tasks', newTaskInput(mp));
    expect(r.status).toBe(403);
    const t = await createTask(mp, 'H');
    r = await post('H', `/api/tt/tasks/${t.id}/reassign`, { ownerId: ids.OW, reason: 'x' });
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toEqual(['ownerId']);
    r = await post('H', `/api/tt/tasks/${t.id}/reassign`, { ownerId: ids.admin1, reason: 'Admin to handle' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    // attachments: a support person without manpower access cannot upload
    const t2 = await createTask({ ...mp, owner: ids.H2 }, 'H');
    await pb.admin.collection('tasks').update(t2.id, { support: [ids.SU] });
    await expect(attach('SU', t2.id)).rejects.toBeTruthy();
    await expect(attach('H2', t2.id)).resolves.toBeTruthy();
  });
});

describe('owner load (Rule 8.9)', () => {
  test('a caller from another department gets the true counts, done tasks excluded', async () => {
    const before = (await api('X', 'GET', `/api/tt/users/${ids.OW}/load`)).body.open;
    const a = await createTask({ target: '2026-12-20' });
    await createTask({ target: '2026-12-20' });
    await pb.admin.collection('tasks').update(a.id, { status: 'done' });
    // X (Stores) cannot see OW's tasks...
    expect((await pb.admin.collection('tasks').getFullList({ filter: `owner="${ids.OW}"` })).length).toBeGreaterThan(0);
    expect((await clients.X.collection('tasks').getFullList({ filter: `owner="${ids.OW}"` })).length).toBe(0);
    // ...but gets the counts.
    const r = await api('X', 'GET', `/api/tt/users/${ids.OW}/load`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ open: before + 1, active: Math.min(before + 1, 5), overdue: r.body.overdue, threshold: 10 });
    expect(Object.keys(r.body).sort()).toEqual(['active', 'open', 'overdue', 'threshold']);
  });
  test('unknown user is 404; signed-out is refused', async () => {
    expect((await api('X', 'GET', '/api/tt/users/nosuchuser0000/load')).status).toBe(404);
    expect((await api(null, 'GET', `/api/tt/users/${ids.OW}/load`)).status).toBe(401);
  });
});

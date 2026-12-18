import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import PocketBase from 'pocketbase';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
let smtp: SMTPServer;
const mails: { to: string; subject: string; text: string }[] = [];
const PW = 'Passw0rd-test';
const TODAY = '2026-12-16';
const ids: Record<string, string> = {};
const clients: Record<string, PocketBase> = {};
const deptId: Record<string, string> = {};
let catId = '';
let areaId = '';

async function mkUser(key: string, dept: string, role: string) {
  const rec = await pb.admin.collection('users').create({
    email: `${key}@test.local`, username: key, name: key, emp_code: `E-${key}`,
    password: PW, passwordConfirm: PW, department: deptId[dept], role, active: true,
  });
  ids[key] = rec.id;
  const c = new PocketBase(pb.url);
  c.autoCancellation(false);
  await c.collection('users').authWithPassword(key, PW);
  clients[key] = c;
}

type Res = { status: number; body: any };
async function api(user: string, method: string, path: string, body?: unknown): Promise<Res> {
  const res = await fetch(pb.url + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-TT-Today': TODAY, Authorization: clients[user].authStore.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const post = (u: string, p: string, b: unknown = {}) => api(u, 'POST', p, b);

async function mkTask(by: string, owner: string, extra: Record<string, unknown> = {}) {
  const r = await post(by, '/api/tt/tasks', {
    title: 'Replace bearing on line 2 gearbox', category: catId, area: areaId, owner: ids[owner], source: 'review',
    priority: 'P2', target: '2026-12-23', doneMeans: 'Gearbox running with new bearing, vibration below 4 mm/s', ...extra,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task as Record<string, any>;
}
const startReview = async (user: string, filters: Record<string, unknown> = {}, present: string[] = []) => {
  const r = await post(user, '/api/tt/reviews', { filters, present: present.map((k) => ids[k]) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.review.id as string;
};
const d = (v: string) => (v || '').slice(0, 10);

beforeAll(async () => {
  smtp = new SMTPServer({
    secure: false, disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true,
    onData(stream, session, cb) {
      simpleParser(stream).then((m) => {
        mails.push({ to: session.envelope.rcptTo[0].address, subject: m.subject || '', text: m.text || '' });
        cb();
      }, cb);
    },
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  pb = await startPb();
  for (const x of await pb.admin.collection('departments').getFullList()) deptId[x.name] = x.id;
  catId = (await pb.admin.collection('categories').getFirstListItem('name="Corrective action"')).id;
  areaId = (await pb.admin.collection('areas').getFirstListItem('name="General"')).id;
  await mkUser('HOD', 'Maintenance', 'hod'); // chair
  await mkUser('HOD2', 'Stores', 'hod');
  await mkUser('HOD3', 'Stores', 'hod');
  await mkUser('ADM', 'Maintenance', 'admin');
  await mkUser('AS', 'Maintenance', 'user'); // assigner, not the chair
  await mkUser('OW', 'Maintenance', 'user'); // present owner
  await mkUser('OW2', 'Maintenance', 'user'); // absent owner
  const addr = smtp.server.address() as { port: number };
  await pb.admin.settings.update({
    meta: { appURL: 'https://tt.example.com', senderAddress: 'tt@test.local', senderName: 'CEL Task Tracker' },
    smtp: { enabled: true, host: '127.0.0.1', port: addr.port, tls: false },
  });
}, 60_000);
afterAll(async () => {
  await pb?.stop();
  await new Promise((r) => smtp?.close(() => r(null)));
});

describe('review lifecycle', () => {
  let review = '';
  let owned: Record<string, any>; // assigned by AS to OW
  let mine: Record<string, any>; // assigned by the chair to the absent OW2

  test('only admin and HOD can chair; HOD is limited to own department; one open review each', async () => {
    expect((await post('AS', '/api/tt/reviews', { filters: {}, present: [] })).status).toBe(403);
    const other = await post('HOD', '/api/tt/reviews', { filters: { departments: [deptId.Stores] }, present: [] });
    expect(other.status).toBe(403);
    review = await startReview('HOD', {}, ['OW']);
    const stored = await pb.admin.collection('reviews').getOne(review);
    expect(stored.filters.departments).toEqual([deptId.Maintenance]);
    const again = await post('HOD', '/api/tt/reviews', { filters: {}, present: [] });
    expect(again.status).toBe(400);
    // reviews are readable by admin/HOD only
    expect((await clients.HOD.collection('reviews').getList(1, 5)).items.length).toBe(1);
    expect((await clients.AS.collection('reviews').getList(1, 5)).items).toEqual([]);
  });

  test('HOD chair cannot change the target of a task they did not assign', async () => {
    owned = await mkTask('AS', 'OW');
    const r = await post('HOD', `/api/tt/tasks/${owned.id}/target`, { newTarget: '2026-12-30', remark: 'Agreed', reviewId: review });
    expect(r.status).toBe(403);
  });

  test('agreed next action date beyond the cap is refused', async () => {
    const r = await post('HOD', `/api/tt/reviews/${review}/entry`, {
      taskId: owned.id, nextAction: 'Fit the new bearing and run a trial', nextActionDate: '2026-12-22',
    });
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: any) => e.field)).toContain('nextActionDate');
  });

  test('entry: next action replaces the pending one, owned by the task owner; priority is manager-only', async () => {
    const upd = await post('OW', `/api/tt/tasks/${owned.id}/update`, {
      latestUpdate: 'Bearing ordered from stores, arriving tomorrow', nextAction: 'Collect bearing from stores',
      nextActionDate: '2026-12-17', status: 'in_progress',
    });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    const r = await post('HOD', `/api/tt/reviews/${review}/entry`, {
      taskId: owned.id, remark: 'Needs to be done before shutdown', nextAction: 'Fit the new bearing and run a trial',
      nextActionDate: '2026-12-18', priority: 'P1', rankOverride: 1,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const t = r.body.task;
    expect(t.next_action_source).toBe('review');
    expect(d(t.next_action_date)).toBe('2026-12-18');
    expect(t.priority).toBe('P1');
    expect(t.rank_override).toBe(1);
    const nas = await pb.admin.collection('next_actions').getFullList({ filter: `task="${owned.id}"`, sort: 'created' });
    expect(nas.map((n) => [n.source, n.outcome, n.owner])).toEqual([
      ['owner', 'replaced', ids.OW],
      ['review', 'pending', ids.OW],
    ]);
    const ev = await pb.admin.collection('task_events').getFullList({ filter: `review="${review}" && task="${owned.id}"` });
    expect(ev.map((x) => x.type).sort()).toEqual(['review_entry', 'review_remark']);
    expect(ev.every((x) => x.source === 'review')).toBe(true);
    // a non-chair cannot post into the review
    expect((await post('AS', `/api/tt/reviews/${review}/entry`, { taskId: owned.id, remark: 'hello there' })).status).toBe(403);
  });

  test('chair changes the target of their own task; the absent owner gets R5 on close', async () => {
    mine = await mkTask('HOD', 'OW2');
    const r = await post('HOD', `/api/tt/tasks/${mine.id}/target`, { newTarget: '2026-12-30', remark: 'Vendor slot moved', reviewId: review });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    mails.length = 0;
    const close = await post('HOD', `/api/tt/reviews/${review}/close`, { filters: { departments: [deptId.Maintenance], absent: [ids.OW2] }, present: [ids.OW] });
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    expect(mails.map((m) => m.to).sort()).toEqual(['ow2@test.local', 'ow@test.local']);
    const absentMail = mails.find((m) => m.to === 'ow2@test.local')!;
    expect(absentMail.subject).toBe('CEL Task Tracker · Review summary · 16-Dec-2026');
    expect(absentMail.text).toContain('Target date changed 23-Dec-2026 to 30-Dec-2026');
    expect(absentMail.text).toContain(`https://tt.example.com/t/${mine.code}`);

    const m = close.body.minutes;
    expect(m.date).toBe(TODAY);
    expect(m.chair.name).toBe('HOD');
    expect(m.present.map((p: any) => p.name)).toEqual(['OW']);
    expect(m.absent.map((p: any) => p.name)).toEqual(['OW2']);
    expect(m.counts).toMatchObject({ tasks: 2, nextActions: 1, targetChanges: 1, remarks: 1 });
  });

  test('the stored summary has every event recorded with the review id', async () => {
    const stored = await pb.admin.collection('reviews').getOne(review);
    expect(d(stored.closed)).toBe(TODAY);
    const events = await pb.admin.collection('task_events').getFullList({ filter: `review="${review}"` });
    expect(events.length).toBe(3);
    expect(stored.summary.events.map((x: any) => x.id).sort()).toEqual(events.map((x) => x.id).sort());
  });

  test('a closed review takes no more entries or target changes; a new review can start', async () => {
    const r = await post('HOD', `/api/tt/reviews/${review}/entry`, { taskId: owned.id, remark: 'one more thing to say' });
    expect(r.status).toBe(400);
    const t = await post('HOD', `/api/tt/tasks/${mine.id}/target`, { newTarget: '2026-12-31', remark: 'x', reviewId: review });
    expect(t.status).toBe(400);
    expect((await post('HOD', `/api/tt/reviews/${review}/close`, {})).status).toBe(400);
    await startReview('HOD');
  });
});

describe('new task in a review', () => {
  test('the chair creates a task in the review: source is Review meeting, it is in the minutes and the R5 mail', async () => {
    const review = await startReview('ADM', {}, ['OW']);
    const denied = await post('AS', '/api/tt/tasks', {
      title: 'Check coolant pump', category: catId, area: areaId, owner: ids.OW, source: 'self', priority: 'P3',
      target: '2026-12-23', doneMeans: 'Pump checked and readings logged', reviewId: review,
    });
    expect(denied.status).toBe(403);

    const t = await mkTask('ADM', 'OW', { source: 'self', reviewId: review, title: 'Clean cooling tower basin' });
    expect(t.source).toBe('review');
    expect(t.assigner).toBe(ids.ADM);
    const ev = await pb.admin.collection('task_events').getFullList({ filter: `task="${t.id}"` });
    expect(ev.map((x) => [x.type, x.source, x.review])).toEqual([['created', 'review', review]]);

    mails.length = 0;
    const close = await post('ADM', `/api/tt/reviews/${review}/close`, { filters: {}, present: [ids.OW] });
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    expect(close.body.minutes.counts).toMatchObject({ tasks: 1, newTasks: 1 });
    const created = close.body.minutes.events.find((x: any) => x.type === 'created');
    expect(created).toMatchObject({ taskId: t.id, data: { priority: 'P2', target: '2026-12-23' } });
    const mail = mails.find((m) => m.to === 'ow@test.local')!;
    expect(mail.text).toContain('New task assigned to you: P2, target 23-Dec-2026');
    expect(mail.text).toContain('Clean cooling tower basin');

    const late = await post('ADM', '/api/tt/tasks', {
      title: 'Check coolant pump', category: catId, area: areaId, owner: ids.OW, source: 'self', priority: 'P3',
      target: '2026-12-23', doneMeans: 'Pump checked and readings logged', reviewId: review,
    });
    expect(late.status).toBe(400);
  });
});

describe('review visibility', () => {
  test('HOD sees reviews they chaired or attended; other HODs see none', async () => {
    const mineId = (await pb.admin.collection('reviews').getFullList({ filter: `chair="${ids.HOD}"` }))[0].id;
    const r = await startReview('ADM', {}, ['HOD2']);
    const seen = async (u: string) => (await clients[u].collection('reviews').getFullList()).map((x) => x.id);
    expect(await seen('ADM')).toContain(r);
    expect(await seen('HOD')).toContain(mineId);
    expect(await seen('HOD')).not.toContain(r);
    expect(await seen('HOD2')).toContain(r);
    expect(await seen('HOD2')).not.toContain(mineId);
    expect(await seen('HOD3')).not.toContain(r);
    expect(await seen('HOD3')).not.toContain(mineId);
    await expect(clients.HOD3.collection('reviews').getOne(r)).rejects.toMatchObject({ status: 404 });
  });
});

describe('presets', () => {
  test('create, update, list and delete', async () => {
    const made = await post('HOD', '/api/tt/review-presets', { name: 'Weekly', filters: { priority: 'P1', includeDone: true } });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const id = made.body.preset.id;
    expect(made.body.preset.filters).toMatchObject({ priority: 'P1', includeDone: true, departments: [deptId.Maintenance] });
    const upd = await post('HOD', '/api/tt/review-presets', { id, name: 'Weekly P1', filters: { priority: 'P1' } });
    expect(upd.body.preset.name).toBe('Weekly P1');
    expect((await post('AS', '/api/tt/review-presets', { name: 'x', filters: {} })).status).toBe(403);
    expect((await api('HOD2', 'DELETE', `/api/tt/review-presets/${id}`)).status).toBe(403);
    const list = await clients.HOD.collection('review_presets').getFullList({ filter: `owner="${ids.HOD}"` });
    expect(list.map((p) => p.name)).toEqual(['Weekly P1']);
    expect((await api('HOD', 'DELETE', `/api/tt/review-presets/${id}`)).status).toBe(200);
  });
});

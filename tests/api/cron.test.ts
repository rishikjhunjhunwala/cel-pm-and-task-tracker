import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
let smtp: SMTPServer;
const mails: { to: string; subject: string; text: string }[] = [];
const ids: Record<string, string> = {};
const PW = 'Passw0rd-test';
const MON = '2026-12-21';

async function digest(today: string) {
  const res = await fetch(`${pb.url}/api/tt/admin/run-digest?today=${today}`, {
    method: 'POST', headers: { Authorization: pb.admin.authStore.token },
  });
  expect(res.status).toBe(200);
  return res.json() as Promise<{ items: number; mails: number; smtp: boolean }>;
}
const logCount = async () => (await pb.admin.collection('notification_log').getFullList()).length;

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

  const dept = await pb.admin.collection('departments').getFirstListItem('name="Maintenance"');
  const cat = await pb.admin.collection('categories').getFirstListItem('name="Corrective action"');
  const area = await pb.admin.collection('areas').getFirstListItem('name="Line 1"');
  for (const [k, role] of [['OW', 'user'], ['AS', 'user'], ['AD', 'admin']]) {
    const r = await pb.admin.collection('users').create({
      email: `${k}@test.local`, username: k, name: k, emp_code: `E-${k}`, password: PW, passwordConfirm: PW,
      department: dept.id, role, active: true,
    });
    ids[k] = r.id;
  }
  await pb.admin.collection('tasks').create({
    code: 'T-100', title: 'Fix gearbox seal', category: cat.id, area: area.id, owner: ids.OW, assigner: ids.AS,
    source: 'review', priority: 'P2', done_means: 'Seal fitted', original_target: '2026-12-30 00:00:00.000Z',
    current_target: '2026-12-30 00:00:00.000Z', status: 'open', status_since: '2026-12-18 00:00:00.000Z',
    last_updated: '2026-12-20 00:00:00.000Z',
  });
  await pb.admin.collection('tasks').create({
    code: 'T-101', title: 'Replace coupling', category: cat.id, area: area.id, owner: ids.OW, assigner: ids.AS,
    source: 'review', priority: 'P3', done_means: 'Coupling replaced', original_target: '2026-12-10 00:00:00.000Z',
    current_target: '2026-12-26 00:00:00.000Z', status: 'open', status_since: '2026-12-18 00:00:00.000Z',
    last_updated: '2026-12-20 00:00:00.000Z',
  });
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

describe('run-digest', () => {
  test('is superuser only', async () => {
    const res = await fetch(`${pb.url}/api/tt/admin/run-digest?today=${MON}`, { method: 'POST' });
    expect([401, 403]).toContain(res.status);
  });

  test('Monday digest: one mail per user, log written; second run sends nothing', async () => {
    const first = await digest(MON);
    expect(first.mails).toBe(2); // owner (R1 x2) and assigner (R1a for the overdue task); the admin has no digest items
    expect(mails.map((m) => m.to).sort()).toEqual(['as@test.local', 'ow@test.local'].sort());
    const ow = mails.find((m) => m.to === 'ow@test.local')!;
    expect(ow.subject).toMatch(/^CEL Task Tracker · \d+ items? · 21-Dec-2026$/);
    expect(ow.text).toContain('https://tt.example.com/t/T-100');
    expect(await logCount()).toBe(first.items);

    mails.length = 0;
    const again = await digest(MON);
    expect(again.mails).toBe(0);
    expect(mails).toHaveLength(0);
  });
});

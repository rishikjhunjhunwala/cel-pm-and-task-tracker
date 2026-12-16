import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const n = require('../../server/pb_hooks/lib/notify.js');
const texts = require('../../server/pb_hooks/lib/texts.js');

const T = '2026-12-16'; // Wednesday
const MON = '2026-12-21';
const S = {
  windows: { P1: 2, P2: 5, P3: 9 }, escalate_multiplier: 2, active_count: 5,
  e1_days: { P1: 2, P2: 7, P3: 7 }, e4_days: 15, f2_days: 3, f3_days: 7,
};
const users = [
  { id: 'own', role: 'user', active: true, email: 'own@x' },
  { id: 'asg', role: 'user', active: true, email: 'asg@x' },
  { id: 'adm', role: 'admin', active: true, email: 'adm@x' },
  { id: 'adm2', role: 'admin', active: true, email: 'adm2@x' },
  { id: 'gone', role: 'admin', active: false, email: 'gone@x' },
];
const task = (o) => Object.assign({
  id: 't1', code: 'T-1', title: 'Seal kit', status: 'open', owner: 'own', assigner: 'asg', priority: 'P2',
  category: 'cat', original_target: '2027-01-30', current_target: '2027-01-30', status_since: '2026-12-15',
  next_action_date: '2027-01-02', last_updated: '2026-12-15', created: '2026-12-10', rank_override: 0,
}, o || {});
const run = (tasks, o) => n.computeNotifications(Object.assign({
  tasks, nextActions: [], events: [], users, settings: S, today: T, log: new Set(), breakdownCategoryId: 'bd',
}, o || {}));
const has = (list, code, to, taskId) => list.some((x) => x.code === code && (!to || x.to === to) && (!taskId || x.taskId === (taskId)));
const codes = (list) => list.map((x) => x.code + ':' + x.to);

describe('rule table', () => {
  it('R1 Monday: owner gets all open tasks', () => {
    const r = run([task({ id: 'a' }), task({ id: 'b' }), task({ id: 'c', status: 'done' })], { today: MON });
    expect(r.filter((x) => x.code === 'R1' && x.to === 'own').map((x) => x.taskId).sort()).toEqual(['a', 'b']);
    expect(has(run([task()], { today: T }), 'R1')).toBe(false);
  });
  it('R1a Monday: assigner gets overdue, passed, late, done, unassigned', () => {
    const tasks = [
      task({ id: 'ov', original_target: '2026-12-10', current_target: '2026-12-30' }),
      task({ id: 'late', next_action_date: '2026-12-01' }),
      task({ id: 'done', status: 'done' }),
      task({ id: 'un', owner: '' }),
      task({ id: 'fine', last_updated: '2026-12-20' }),
    ];
    const r = run(tasks, { today: MON }).filter((x) => x.code === 'R1a' && x.to === 'asg').map((x) => x.taskId).sort();
    expect(r).toEqual(['done', 'late', 'ov', 'un']);
    expect(has(run(tasks, { today: T }), 'R1a')).toBe(false);
  });
  it('R2 two days before target', () => {
    expect(has(run([task({ current_target: '2026-12-18' })]), 'R2', 'own')).toBe(true);
    expect(has(run([task({ current_target: '2026-12-19' })]), 'R2')).toBe(false);
  });
  it('R3 on target day unless done', () => {
    expect(has(run([task({ current_target: T })]), 'R3', 'own')).toBe(true);
    expect(has(run([task({ current_target: T, status: 'done' })]), 'R3')).toBe(false);
  });
  it('R4 Active task with late/due update', () => {
    expect(has(run([task({ last_updated: '2026-12-10' })]), 'R4', 'own')).toBe(true);
    expect(has(run([task()]), 'R4')).toBe(false);
  });
  it('R4 skips tasks outside the Active top 5', () => {
    const many = [];
    for (let i = 0; i < 6; i++) many.push(task({ id: 'x' + i, rank_override: i + 1, last_updated: '2026-12-10' }));
    const r = run(many).filter((x) => x.code === 'R4').map((x) => x.taskId).sort();
    expect(r).toEqual(['x0', 'x1', 'x2', 'x3', 'x4']);
  });
  it('R6 target change dated yesterday', () => {
    const ev = [{ task: 't1', type: 'target_change', date: '2026-12-15' }];
    expect(has(run([task()], { events: ev }), 'R6', 'own')).toBe(true);
    expect(has(run([task()], { events: [{ task: 't1', type: 'target_change', date: '2026-12-14' }] }), 'R6')).toBe(false);
  });
  it('F1 day after target: owner and assigner', () => {
    const r = run([task({ original_target: '2026-12-15', current_target: '2026-12-15' })]);
    expect(has(r, 'F1', 'own')).toBe(true);
    expect(has(r, 'F1', 'asg')).toBe(true);
  });
  it('F2 done for f2_days+1: assigner', () => {
    const r = run([task({ status: 'done', status_since: '2026-12-12' })]);
    expect(codes(r.filter((x) => x.code === 'F2'))).toEqual(['F2:asg']);
    expect(has(run([task({ status: 'done', status_since: '2026-12-13' })]), 'F2')).toBe(false);
  });
  it('F3 waiting for f3_days+1: owner and assigner', () => {
    const r = run([task({ status: 'waiting', status_since: '2026-12-08' })]);
    expect(codes(r.filter((x) => x.code === 'F3')).sort()).toEqual(['F3:asg', 'F3:own']);
    expect(has(run([task({ status: 'waiting', status_since: '2026-12-09' })]), 'F3')).toBe(false);
  });
  it('E1 overdue beyond limit: assigner + admins, immediate, active users only', () => {
    const r = run([task({ priority: 'P1', original_target: '2026-12-13', current_target: '2026-12-13' })]);
    const e1 = r.filter((x) => x.code === 'E1');
    expect(e1.map((x) => x.to).sort()).toEqual(['adm', 'adm2', 'asg']);
    expect(e1.every((x) => x.immediate)).toBe(true);
    expect(has(run([task({ priority: 'P1', original_target: '2026-12-14', current_target: '2026-12-14' })]), 'E1')).toBe(false);
  });
  it('E3 Active task stalled 2x window; key follows last_updated', () => {
    const t = task({ last_updated: '2026-12-06' }); // 10 days, P2 window 5 -> 10
    const r = run([t]);
    const e3 = r.filter((x) => x.code === 'E3');
    expect(e3.map((x) => x.to).sort()).toEqual(['adm', 'adm2', 'asg']);
    expect(e3[0].key).toContain('2026-12-06');
    expect(has(run([task({ last_updated: '2026-12-07' })]), 'E3')).toBe(false);
  });
  it('E4 breakdown open longer than e4_days: admins only', () => {
    const r = run([task({ category: 'bd', created: '2026-11-30' })]);
    expect(r.filter((x) => x.code === 'E4').map((x) => x.to).sort()).toEqual(['adm', 'adm2']);
    expect(has(run([task({ category: 'bd', created: '2026-12-01' })]), 'E4')).toBe(false);
    expect(has(run([task({ category: 'other', created: '2026-11-01' })]), 'E4')).toBe(false);
  });
});

describe('extras', () => {
  it('self-assigned: no F1, R3 the day before', () => {
    const t = task({ assigner: 'own', original_target: '2026-12-15', current_target: '2026-12-15' });
    expect(has(run([t]), 'F1')).toBe(false);
    expect(has(run([task({ assigner: 'own', current_target: '2026-12-17' })], { today: '2026-12-17' }), 'R3', 'own')).toBe(true);
  });
  it('owner null: no owner codes, R1a lists it', () => {
    const t = task({ owner: '', current_target: T });
    const r = run([t], { today: MON });
    expect(r.some((x) => x.to === 'own')).toBe(false);
    expect(has(r, 'R1a', 'asg', 't1')).toBe(true);
    expect(has(run([t]), 'R3')).toBe(false);
  });
  it('deactivated users get nothing', () => {
    const r = run([task({ priority: 'P1', original_target: '2026-12-01', current_target: '2026-12-01' })]);
    expect(r.some((x) => x.to === 'gone')).toBe(false);
  });
  it('all keys in log -> nothing', () => {
    const tasks = [task({ current_target: T, original_target: '2026-12-10', last_updated: '2026-12-01' })];
    const first = run(tasks, { today: MON });
    expect(first.length).toBeGreaterThan(3);
    const again = run(tasks, { today: MON, log: new Set(first.map((x) => x.key)) });
    expect(again).toEqual([]);
  });
  it('two codes for one user -> one digest with both lines', () => {
    const items = [
      { to: 'own', code: 'R3', taskId: 't1', key: 'k1', immediate: false },
      { to: 'own', code: 'R4', taskId: 't1', key: 'k2', immediate: false },
    ];
    const d = texts.buildDigest('own', items, [task({ current_target: T })], T, 'https://tt.example.com');
    expect(d.text).toContain('R3');
    expect(d.text).toContain('R4');
    expect(d.text).toContain('https://tt.example.com/t/T-1');
    expect(d.subject).toBe('CEL Task Tracker · 2 items · 16-Dec-2026');
  });
  it('digest subject for three items', () => {
    const items = [1, 2, 3].map((i) => ({ to: 'own', code: 'R1', taskId: 't' + i, key: 'k' + i, immediate: false }));
    const ts = [1, 2, 3].map((i) => task({ id: 't' + i, code: 'T-' + i }));
    expect(texts.buildDigest('own', items, ts, T, 'https://h').subject).toBe('CEL Task Tracker · 3 items · 16-Dec-2026');
  });
});

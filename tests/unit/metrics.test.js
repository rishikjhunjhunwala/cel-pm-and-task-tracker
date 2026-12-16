import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const m = require('../../server/pb_hooks/lib/metrics.js');

const T = '2026-12-16';
const S = { windows: { P1: 2, P2: 5, P3: 9 }, active_count: 5 };
const task = (o) => Object.assign({
  id: 't1', owner: 'u1', priority: 'P2', status: 'open', original_target: '2026-12-30', current_target: '2026-12-30',
  status_since: '2026-12-10', next_action_date: '', last_updated: '2026-12-15', created: '2026-12-01',
}, o || {});

describe('daysOverdue / overdueBucket', () => {
  it('counts from original target', () => expect(m.daysOverdue(task({ original_target: '2026-12-12', current_target: '2026-12-22' }), T)).toBe(4));
  it('0 when not past', () => expect(m.daysOverdue(task({ original_target: '2026-12-16' }), T)).toBe(0));
  it('0 when closed or dropped', () => {
    expect(m.daysOverdue(task({ original_target: '2026-12-01', status: 'closed' }), T)).toBe(0);
    expect(m.daysOverdue(task({ original_target: '2026-12-01', status: 'dropped' }), T)).toBe(0);
  });
  it('0 when done (pending verification)', () => {
    const t = task({ original_target: '2026-12-01', status: 'done' });
    expect(m.daysOverdue(t, T)).toBe(0);
    expect(m.overdueBucket(m.daysOverdue(t, T))).toBe('on_time');
  });
  it('buckets', () => {
    expect(m.overdueBucket(0)).toBe('on_time');
    expect(m.overdueBucket(1)).toBe('1-7');
    expect(m.overdueBucket(7)).toBe('1-7');
    expect(m.overdueBucket(8)).toBe('8-15');
    expect(m.overdueBucket(15)).toBe('8-15');
    expect(m.overdueBucket(16)).toBe('16-30');
    expect(m.overdueBucket(30)).toBe('16-30');
    expect(m.overdueBucket(31)).toBe('>30');
  });
});

describe('updateStatus', () => {
  it('late when next action date passed', () => expect(m.updateStatus(task({ priority: 'P1', next_action_date: '2026-12-15' }), T, S)).toBe('late'));
  it('due when next action date is today', () => expect(m.updateStatus(task({ next_action_date: T }), T, S)).toBe('due'));
  it('late when window exceeded', () => expect(m.updateStatus(task({ priority: 'P1', last_updated: '2026-12-13' }), T, S)).toBe('late'));
  it('due when exactly window', () => expect(m.updateStatus(task({ priority: 'P1', last_updated: '2026-12-14' }), T, S)).toBe('due'));
  it('on_time otherwise', () => expect(m.updateStatus(task({ priority: 'P1', last_updated: '2026-12-15', next_action_date: '2026-12-20' }), T, S)).toBe('on_time'));
  it('baseline falls back to created', () => expect(m.updateStatus(task({ last_updated: '', created: '2026-12-01' }), T, S)).toBe('late'));
  it('on_time for non-open statuses', () => expect(m.updateStatus(task({ status: 'done', last_updated: '2026-11-01' }), T, S)).toBe('on_time'));
});

describe('commitmentKept', () => {
  const na = (due, outcome) => ({ task: 't', owner: 'u1', text: 'x', due, outcome });
  it('5 of 6 kept -> 83', () => {
    const list = [1, 2, 3, 4, 5].map((d) => na('2026-12-0' + d, 'kept')).concat([na('2026-12-06', 'not_kept')]);
    expect(m.commitmentKept(list, '2026-12-01', '2026-12-07')).toEqual({ due: 6, kept: 5, pct: 83 });
  });
  it('null pct when none due', () => expect(m.commitmentKept([], '2026-12-01', '2026-12-07')).toEqual({ due: 0, kept: 0, pct: null }));
  it('excludes replaced and out of range; pending counts as due', () => {
    const list = [na('2026-12-02', 'replaced'), na('2026-12-03', 'pending'), na('2026-12-04', 'kept'), na('2026-12-09', 'kept')];
    expect(m.commitmentKept(list, '2026-12-01', '2026-12-07')).toEqual({ due: 2, kept: 1, pct: 50 });
  });
});

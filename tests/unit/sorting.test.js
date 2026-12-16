import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const s = require('../../server/pb_hooks/lib/sorting.js');

const T = '2026-12-16';
const S = { windows: { P1: 2, P2: 5, P3: 9 }, active_count: 5 };
const task = (o) => Object.assign({
  id: 't1', owner: 'u1', priority: 'P2', status: 'open', original_target: '2027-01-30', current_target: '2027-01-30',
  status_since: '2026-12-10', next_action_date: '2026-12-30', last_updated: '2026-12-15', created: '2026-12-01', rank_override: 0,
}, o || {});
const sortIds = (arr) => arr.slice().sort((a, b) => s.compareForReview(a, b, T, S)).map((t) => t.id);

describe('reviewGroup', () => {
  it('seal kit -> 1', () => expect(s.reviewGroup(task({ original_target: '2026-12-12', current_target: '2026-12-22' }), T, S)).toBe(1));
  it('RCA late -> 2', () => expect(s.reviewGroup(task({ priority: 'P1', next_action_date: '2026-12-15' }), T, S)).toBe(2));
  it('target 8 days out -> 4', () => expect(s.reviewGroup(task({ current_target: '2026-12-24' }), T, S)).toBe(4));
  it('target 7 days out -> 3', () => expect(s.reviewGroup(task({ current_target: '2026-12-23' }), T, S)).toBe(3));
  it('waiting overdue -> 5', () => expect(s.reviewGroup(task({ status: 'waiting', original_target: '2026-12-01' }), T, S)).toBe(5));
  it('done -> 5', () => expect(s.reviewGroup(task({ status: 'done' }), T, S)).toBe(5));
});

describe('compareForReview', () => {
  it('group 1: priority then days overdue', () => {
    const a = task({ id: 'a', priority: 'P2', original_target: '2026-12-01' });
    const b = task({ id: 'b', priority: 'P1', original_target: '2026-12-14' });
    const c = task({ id: 'c', priority: 'P1', original_target: '2026-12-10' });
    expect(sortIds([a, b, c])).toEqual(['c', 'b', 'a']);
  });
  it('group 2: priority before staleness', () => {
    const a = task({ id: 'a', priority: 'P3', next_action_date: '2026-12-15', last_updated: '2026-12-01' });
    const b = task({ id: 'b', priority: 'P1', next_action_date: '2026-12-15', last_updated: '2026-12-14' });
    expect(sortIds([a, b])).toEqual(['b', 'a']);
  });
  it('group 3: priority before target', () => {
    const a = task({ id: 'a', priority: 'P3', current_target: '2026-12-18' });
    const b = task({ id: 'b', priority: 'P1', current_target: '2026-12-22' });
    expect(sortIds([a, b])).toEqual(['b', 'a']);
  });
  it('group 4: priority before target', () => {
    const a = task({ id: 'a', priority: 'P3', current_target: '2027-01-10' });
    const b = task({ id: 'b', priority: 'P1', current_target: '2027-01-20' });
    expect(sortIds([a, b])).toEqual(['b', 'a']);
  });
  it('group 2: longest since last_updated first', () => {
    const a = task({ id: 'a', next_action_date: '2026-12-15', last_updated: '2026-12-14' });
    const b = task({ id: 'b', next_action_date: '2026-12-15', last_updated: '2026-12-10' });
    expect(sortIds([a, b])).toEqual(['b', 'a']);
  });
  it('groups 3 and 4: nearest current_target first', () => {
    const a = task({ id: 'a', current_target: '2026-12-22' });
    const b = task({ id: 'b', current_target: '2026-12-18' });
    const c = task({ id: 'c', current_target: '2027-01-20' });
    const d = task({ id: 'd', current_target: '2027-01-10' });
    expect(sortIds([a, c, d, b])).toEqual(['b', 'a', 'd', 'c']);
  });
  it('group 5: longest status_since first', () => {
    const a = task({ id: 'a', status: 'waiting', status_since: '2026-12-10' });
    const b = task({ id: 'b', status: 'waiting', status_since: '2026-12-01' });
    expect(sortIds([a, b])).toEqual(['b', 'a']);
  });
  it('orders by group first, id as final tiebreak', () => {
    const g4 = task({ id: 'g4' });
    const g1 = task({ id: 'g1', original_target: '2026-12-01' });
    const x = task({ id: 'x' });
    const w = task({ id: 'w', status: 'waiting' });
    expect(sortIds([w, g4, x, g1])).toEqual(['g1', 'g4', 'x', 'w']);
  });
  it('sorts unassigned tasks', () => {
    const a = task({ id: 'a', owner: null, original_target: '2026-12-01' });
    const b = task({ id: 'b' });
    expect(sortIds([b, a])).toEqual(['a', 'b']);
  });
});

describe('rankOwnerTasks', () => {
  const seven = () => [1, 2, 3, 4, 5, 6, 7].map((n) => task({ id: 't' + n, current_target: '2027-01-0' + n }));
  it('exactly 5 active', () => {
    const r = s.rankOwnerTasks(seven(), T, S);
    expect(r.length).toBe(7);
    expect(r.filter((x) => x.active).length).toBe(5);
    expect(r[0]).toEqual({ id: 't1', rank: 1, active: true });
  });
  it('rank_override puts task first and pushes 5th out', () => {
    const ts = seven();
    ts[6].rank_override = 1;
    const r = s.rankOwnerTasks(ts, T, S);
    expect(r[0].id).toBe('t7');
    expect(r.filter((x) => x.active).map((x) => x.id)).toEqual(['t7', 't1', 't2', 't3', 't4']);
    expect(r[5].active).toBe(false);
  });
  it('overrides ordered ascending', () => {
    const ts = seven();
    ts[6].rank_override = 2; ts[5].rank_override = 1;
    expect(s.rankOwnerTasks(ts, T, S).slice(0, 3).map((x) => x.id)).toEqual(['t6', 't7', 't1']);
  });
  it('excludes unassigned and non-open tasks', () => {
    const ts = [task({ id: 'a', owner: null }), task({ id: 'b', owner: '' }), task({ id: 'c', status: 'done' }), task({ id: 'd', status: 'closed' }), task({ id: 'e' })];
    expect(s.rankOwnerTasks(ts, T, S)).toEqual([{ id: 'e', rank: 1, active: true }]);
  });
});

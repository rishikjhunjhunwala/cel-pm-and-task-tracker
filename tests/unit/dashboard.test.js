import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const m = require('../../server/pb_hooks/lib/metrics.js');
const d = require('../../server/pb_hooks/lib/dates.js');

const T = '2026-12-16'; // Wednesday, ISO week 2026-W51 (Mon 14-Dec)
const S = { windows: { P1: 2, P2: 5, P3: 9 }, active_count: 5, commitment_target: 80 };
const DEPTS = [{ id: 'dm', name: 'Maintenance' }, { id: 'dp', name: 'Production' }];
const task = (o) => Object.assign({
  id: 't1', code: 'T-1', title: 'Task', owner: 'u1', ownerName: 'Asha', department: 'dm', category: 'Breakdown', priority: 'P2',
  status: 'open', original_target: '2026-12-30', waiting_on: '', created: '2026-11-01', closed_at: '',
}, o || {});
const na = (o) => Object.assign({ owner: 'u1', due: '2026-12-10', outcome: 'kept' }, o || {});
const build = (tasks, nas, snaps, depts) => m.buildDashboard(tasks, nas || [], snaps || [], T, S, depts || ['dm'], DEPTS);

describe('isoWeek / weekStart', () => {
  it('ISO week labels', () => {
    expect(d.isoWeek('2026-12-16')).toBe('2026-W51');
    expect(d.isoWeek('2026-12-14')).toBe('2026-W51');
    expect(d.isoWeek('2026-12-20')).toBe('2026-W51');
    expect(d.isoWeek('2026-12-21')).toBe('2026-W52');
    expect(d.isoWeek('2027-01-03')).toBe('2026-W53');
    expect(d.isoWeek('2027-01-04')).toBe('2027-W01');
    expect(d.isoWeek('2021-01-03')).toBe('2020-W53');
  });
  it('weekStart is the Monday', () => {
    expect(d.weekStart('2026-12-16')).toBe('2026-12-14');
    expect(d.weekStart('2026-12-14')).toBe('2026-12-14');
    expect(d.weekStart('2026-12-20')).toBe('2026-12-14');
  });
});

describe('headline', () => {
  it('overdue % = overdue open / open, rounded; done is not overdue and not open', () => {
    const tasks = [
      task({ id: 'a', original_target: '2026-12-10' }),
      task({ id: 'b', original_target: '2026-12-01', status: 'waiting' }),
      task({ id: 'c' }),
      task({ id: 'd', original_target: '2026-12-01', status: 'done' }),
    ];
    const h = build(tasks).headline;
    expect(h.open.value).toBe(3);
    expect(h.overdue.count).toBe(2);
    expect(h.overdue.pct).toBe(67);
  });
  it('null overdue % with nothing open', () => {
    expect(build([]).headline.overdue.pct).toBe(null);
  });
  it('opened / closed this week (Mon-Sun containing today); last week from tasks when no snapshot', () => {
    const tasks = [
      task({ id: 'a', created: '2026-12-14' }),
      task({ id: 'b', created: '2026-12-16', status: 'closed', closed_at: '2026-12-15' }),
      task({ id: 'c', created: '2026-12-09', status: 'closed', closed_at: '2026-12-11' }),
      task({ id: 'x', created: '2026-12-13' }),
    ];
    const h = build(tasks).headline;
    expect(h.opened).toEqual({ value: 2, prev: 2 });
    expect(h.closed).toEqual({ value: 1, prev: 1 });
    expect(h.open.prev).toBe(null);
    expect(h.overdue.prevPct).toBe(null);
  });
  it('last-week open / overdue come from the stored snapshot', () => {
    const snap = { week: '2026-W50', data: { departments: { dm: { n: { open: 10, overdue: 4, opened: 3, closed: 2, due: 0, kept: 0 } } } } };
    const h = build([task()], [], [snap]).headline;
    expect(h.open.prev).toBe(10);
    expect(h.overdue.prevCount).toBe(4);
    expect(h.overdue.prevPct).toBe(40);
    expect(h.opened.prev).toBe(3);
    expect(h.closed.prev).toBe(2);
  });
});

describe('commitment kept', () => {
  it('4 weeks ending today (27 days back), replaced excluded, per person with this-week figure', () => {
    const nas = [
      na({ due: '2026-11-19' }), // day 27 back: in
      na({ due: '2026-11-18' }), // out
      na({ due: '2026-12-15', outcome: 'not_kept' }),
      na({ due: '2026-12-14', outcome: 'replaced' }),
      na({ due: '2026-12-16', outcome: 'pending' }),
      na({ due: '2026-12-17', outcome: 'pending' }), // not due yet
    ];
    const dash = build([task()], nas);
    expect(dash.headline.kept).toMatchObject({ due: 3, kept: 1, pct: 33 });
    const p = dash.keptByPerson.find((x) => x.owner === 'u1');
    expect(p.name).toBe('Asha');
    expect(p.fourWeek).toMatchObject({ due: 3, kept: 1, pct: 33 });
    expect(p.week).toMatchObject({ due: 2, kept: 0, pct: 0 });
    expect(dash.target).toBe(80);
  });
  it('headline kept % rounds down like commitmentKept (2 of 3 = 66, not 67)', () => {
    const nas = [na({ due: '2026-12-10' }), na({ due: '2026-12-11' }), na({ due: '2026-12-15', outcome: 'not_kept' })];
    const h = build([task()], nas).headline;
    expect(h.kept).toMatchObject({ due: 3, kept: 2, pct: 66 });
    expect(h.kept.pct).toBe(m.commitmentKept(nas, '2026-11-19', T).pct);
    const mk = (week, due, kept) => ({ week, data: { departments: { dm: { n: { open: 0, overdue: 0, opened: 0, closed: 0, due, kept } } } } });
    expect(build([task()], [], [mk('2026-W50', 3, 2)]).headline.kept.prevPct).toBe(66);
  });
  it('previous kept % from the four prior snapshots when present', () => {
    const mk = (week, due, kept) => ({ week, data: { departments: { dm: { n: { open: 0, overdue: 0, opened: 0, closed: 0, due, kept } } } } });
    const h = build([task()], [], [mk('2026-W47', 4, 2), mk('2026-W50', 6, 6), mk('2026-W40', 100, 0)]).headline;
    expect(h.kept.prevPct).toBe(80);
  });
});

describe('load by person', () => {
  it('open tasks per owner by overdue bucket, busiest first', () => {
    const tasks = [
      task({ id: 'a' }), task({ id: 'b', original_target: '2026-12-10' }), task({ id: 'c', original_target: '2026-11-01' }),
      task({ id: 'e', owner: 'u2', ownerName: 'Bala' }), task({ id: 'f', status: 'closed', closed_at: '2026-12-01' }),
    ];
    const l = build(tasks).loadByPerson;
    expect(l.map((x) => x.name)).toEqual(['Asha', 'Bala']);
    expect(l[0]).toMatchObject({ total: 3, buckets: { on_time: 1, '1-7': 1, '8-15': 0, '16-30': 0, '>30': 1 } });
    expect(l[1].total).toBe(1);
  });
});

describe('12-week trends', () => {
  it('opened vs closed: snapshots for past weeks, live current week, missing = 0, overdue % gap = null', () => {
    const snap = { week: '2026-W49', data: { departments: { dm: { n: { open: 8, overdue: 2, opened: 5, closed: 3, due: 0, kept: 0 } } } } };
    const dash = build([task({ created: '2026-12-15' })], [], [snap]);
    expect(dash.openedClosed12w).toHaveLength(12);
    expect(dash.openedClosed12w[11]).toMatchObject({ week: '2026-W51', opened: 1, closed: 0 });
    expect(dash.openedClosed12w[9]).toMatchObject({ week: '2026-W49', opened: 5, closed: 3 });
    expect(dash.openedClosed12w[0]).toMatchObject({ week: '2026-W40', opened: 0, closed: 0 });
    expect(dash.overduePct12w[9]).toMatchObject({ week: '2026-W49', pct: 25 });
    expect(dash.overduePct12w[8].pct).toBe(null);
    expect(dash.overduePct12w[11].pct).toBe(0);
  });
  it('sums only the selected departments', () => {
    const snap = { week: '2026-W50', data: { departments: {
      dm: { n: { open: 4, overdue: 1, opened: 1, closed: 1, due: 0, kept: 0 } },
      dp: { n: { open: 6, overdue: 3, opened: 2, closed: 0, due: 0, kept: 0 } },
    } } };
    expect(build([], [], [snap], ['dm', 'dp']).headline.open.prev).toBe(10);
    expect(build([], [], [snap], ['dp']).headline.open.prev).toBe(6);
  });
  it('restricted part of a snapshot counts only when present (endpoint strips it)', () => {
    const base = { open: 4, overdue: 1, opened: 1, closed: 1, due: 0, kept: 0 };
    const snap = (r) => ({ week: '2026-W50', data: { departments: { dm: r ? { n: base, r: base } : { n: base } } } });
    expect(build([], [], [snap(true)]).headline.open.prev).toBe(8);
    expect(build([], [], [snap(false)]).headline.open.prev).toBe(4);
  });
});

describe('category, waiting on, oldest overdue', () => {
  it('open and overdue by category', () => {
    const tasks = [task({ id: 'a' }), task({ id: 'b', original_target: '2026-12-01' }), task({ id: 'c', category: 'Spares', original_target: '2026-12-01', status: 'done' })];
    expect(build(tasks).byCategory).toEqual([{ category: 'Breakdown', open: 2, overdue: 1 }]);
  });
  it('waiting on groups by department name (case-insensitive) else Vendor / other', () => {
    const tasks = [
      task({ id: 'a', status: 'waiting', waiting_on: 'production' }),
      task({ id: 'b', status: 'waiting', waiting_on: ' PRODUCTION ' }),
      task({ id: 'c', status: 'waiting', waiting_on: 'Siemens' }),
      task({ id: 'e', status: 'open', waiting_on: 'Production' }),
    ];
    expect(build(tasks).waitingOn).toEqual([{ label: 'Production', count: 2 }, { label: 'Vendor / other', count: 1 }]);
  });
  it('10 oldest overdue, most days first, titles only', () => {
    const tasks = [];
    for (let i = 1; i <= 12; i++) tasks.push(task({ id: 'o' + i, title: 'Late ' + i, original_target: d.addDays(T, -i) }));
    tasks.push(task({ id: 'ok' }), task({ id: 'dn', status: 'done', original_target: '2026-01-01' }));
    const list = build(tasks).oldestOverdue;
    expect(list).toHaveLength(10);
    expect(list[0]).toMatchObject({ id: 'o12', title: 'Late 12', days: 12 });
    expect(list[9].days).toBe(3);
    expect(Object.keys(list[0]).sort()).toEqual(['code', 'days', 'id', 'owner', 'ownerName', 'priority', 'title']);
  });
});

describe('department filter', () => {
  it('ignores tasks outside the selected departments', () => {
    const tasks = [task({ id: 'a' }), task({ id: 'b', department: 'dp' })];
    expect(build(tasks, [], [], ['dm']).headline.open.value).toBe(1);
    expect(build(tasks, [], [], ['dm', 'dp']).headline.open.value).toBe(2);
  });
});

describe('buildSnapshot', () => {
  it('per department totals for the week before today, normal and restricted apart', () => {
    const tasks = [
      task({ id: 'a' }), task({ id: 'b', original_target: '2026-12-01' }),
      task({ id: 'r', restricted: true, original_target: '2026-12-01' }),
      task({ id: 'c', created: '2026-12-15', status: 'closed', closed_at: '2026-12-16' }),
      task({ id: 'p', department: 'dp', created: '2026-12-17' }),
    ];
    const nas = [na({ due: '2026-12-15', department: 'dm' }), na({ due: '2026-12-16', outcome: 'not_kept', department: 'dm' }), na({ due: '2026-12-08', department: 'dm' })];
    const s = m.buildSnapshot(tasks, nas, '2026-12-21'); // Monday run: week W51 just ended
    expect(s.week).toBe('2026-W51');
    expect(s.data.departments.dm.n).toEqual({ open: 2, overdue: 1, opened: 1, closed: 1, due: 2, kept: 1 });
    expect(s.data.departments.dm.r).toMatchObject({ open: 1, overdue: 1 });
    expect(s.data.departments.dp.n.opened).toBe(1);
  });
});

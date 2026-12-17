import { describe, expect, test } from 'vitest';
import { stateLabel as label, type TaskLike } from './format';

const today = '2026-12-16';
const base: TaskLike = {
  status: 'open',
  priority: 'P2',
  original_target: '2026-12-30',
  current_target: '2026-12-30',
  next_action_date: '2026-12-20',
  last_updated: '2026-12-15',
  created: '2026-12-01',
  waiting_on: '',
};
const t = (x: Partial<TaskLike>): TaskLike => ({ ...base, ...x });
const S = { windows: { P1: 2, P2: 5, P3: 9 } };
const stateLabel = (x: TaskLike, d: string) => label(x, d, S);

describe('stateLabel', () => {
  test('overdue counts from the original target', () => {
    expect(stateLabel(t({ original_target: '2026-12-12', current_target: '2026-12-25' }), today)).toBe('+4 days overdue');
  });
  test('singular day; overdue and target passed shows both', () => {
    expect(stateLabel(t({ original_target: '2026-12-15', current_target: '2026-12-15' }), today)).toBe(
      '+1 day overdue · Target passed – assigner review',
    );
  });
  test('overdue with the current target still ahead shows only overdue', () => {
    expect(stateLabel(t({ original_target: '2026-12-12', current_target: '2026-12-20' }), today)).toBe('+4 days overdue');
  });
  test('due in n days uses the current target', () => {
    expect(stateLabel(t({ current_target: '2026-12-23', original_target: '2026-12-23' }), today)).toBe('Due in 7 days');
    expect(stateLabel(t({ current_target: '2026-12-17', original_target: '2026-12-17' }), today)).toBe('Due in 1 day');
  });
  test('due today', () => {
    expect(stateLabel(t({ current_target: today, original_target: today }), today)).toBe('Due today');
  });
  test('more than 7 days out and updated is On track', () => {
    expect(stateLabel(t({ current_target: '2026-12-24', original_target: '2026-12-24' }), today)).toBe('On track');
  });
  test('target passed but not overdue shows the assigner-review label', () => {
    expect(stateLabel(t({ original_target: '2026-12-30', current_target: '2026-12-10' }), today)).toBe(
      'Target passed – assigner review',
    );
  });
  test('update late', () => {
    expect(stateLabel(t({ next_action_date: '2026-12-14' }), today)).toBe('Update late');
    expect(stateLabel(t({ last_updated: '2026-12-01' }), today)).toBe('Update late');
  });
  test('waiting', () => {
    expect(stateLabel(t({ status: 'waiting', waiting_on: 'HR' }), today)).toBe('Waiting on HR');
  });
  test('done', () => {
    expect(stateLabel(t({ status: 'done' }), today)).toBe('Done · verify');
  });
  test('precedence: done > waiting > overdue > target passed > update late > due soon', () => {
    const overdue = { original_target: '2026-12-12', current_target: '2026-12-12', next_action_date: '2026-12-10' };
    expect(stateLabel(t({ ...overdue, status: 'done' }), today)).toBe('Done · verify');
    expect(stateLabel(t({ ...overdue, status: 'waiting', waiting_on: 'HR' }), today)).toBe('Waiting on HR');
    expect(stateLabel(t(overdue), today)).toBe('+4 days overdue · Target passed – assigner review');
    const passed = { original_target: '2026-12-30', current_target: '2026-12-10', next_action_date: '2026-12-10' };
    expect(stateLabel(t(passed), today)).toBe('Target passed – assigner review');
    const late = { current_target: '2026-12-18', original_target: '2026-12-18', next_action_date: '2026-12-10' };
    expect(stateLabel(t(late), today)).toBe('Update late');
  });
});

describe('stateLabel uses the settings windows, not fixed ones', () => {
  test('a P2 task last updated 10 days ago is on time with a 20-day window', () => {
    const x = t({ last_updated: '2026-12-06', next_action_date: '2026-12-20', current_target: '2026-12-30', original_target: '2026-12-30' });
    expect(label(x, today, { windows: { P1: 2, P2: 5, P3: 9 } })).toBe('Update late');
    expect(label(x, today, { windows: { P1: 2, P2: 20, P3: 9 } })).toBe('On track');
  });
});

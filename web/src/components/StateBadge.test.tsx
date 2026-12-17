import { describe, expect, test } from 'vitest';
import { task } from '../screens/testData';
import { stateOf } from './StateBadge';

const today = '2026-12-16';

describe('stateOf', () => {
  test('uses the settings windows for update late (no fixed windows)', () => {
    const t = task({ priority: 'P2', last_updated: '2026-12-06', next_action_date: '2026-12-20', current_target: '2026-12-30', original_target: '2026-12-30' });
    expect(stateOf(t, today, { windows: { P1: 2, P2: 5, P3: 9 } })).toEqual({ label: 'Update late', tone: 'amber' });
    expect(stateOf(t, today, { windows: { P1: 2, P2: 20, P3: 9 } })).toEqual({ label: 'On track', tone: 'green' });
  });
  test('overdue and target passed: both labels, red', () => {
    const t = task({ original_target: '2026-12-12', current_target: '2026-12-12' });
    expect(stateOf(t, today, { windows: { P1: 2, P2: 5, P3: 9 } })).toEqual({ label: '+4 days overdue · Target passed – assigner review', tone: 'red' });
  });
});

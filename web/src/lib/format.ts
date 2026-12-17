import * as datesNs from '@rules/dates.js';
import * as rulesNs from '@rules/rules.js';
import * as metricsNs from '@rules/metrics.js';

// The shared rules are CommonJS; depending on the bundler the namespace is the exports
// object itself or wraps it as `default`.
function cjs<T>(ns: unknown): T {
  const m = ns as { default?: T };
  return (m.default ?? m) as T;
}
export const dates = cjs<typeof datesNs>(datesNs);
const rules = cjs<{ isTargetPassed(t: TaskLike, today: string): boolean }>(rulesNs);
const metrics = cjs<{
  daysOverdue(t: TaskLike, today: string): number;
  updateStatus(t: TaskLike, today: string, s: { windows: Record<string, number> }): string;
}>(metricsNs);

export interface TaskLike {
  status: string;
  priority: 'P1' | 'P2' | 'P3' | string;
  original_target: string;
  current_target: string;
  next_action_date?: string;
  last_updated?: string;
  created: string;
  waiting_on?: string;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export const TARGET_PASSED = 'Target passed – assigner review';

/** State text of a task. `settings` is the settings record (update windows), see fetchSettings. */
export function stateLabel(task: TaskLike, today: string, settings: { windows: Record<string, number> }): string {
  if (task.status === 'done') return 'Done · verify';
  if (task.status === 'waiting') return `Waiting on ${task.waiting_on ?? ''}`.trim();
  const over = metrics.daysOverdue(task, today);
  const passed = rules.isTargetPassed(task, today);
  if (over > 0) return `+${plural(over, 'day')} overdue${passed ? ` · ${TARGET_PASSED}` : ''}`;
  if (passed) return TARGET_PASSED;
  if (metrics.updateStatus(task, today, settings) === 'late') return 'Update late';
  const left = dates.diffDays(task.current_target, today);
  if (left === 0) return 'Due today';
  if (left > 0 && left <= 7) return `Due in ${plural(left, 'day')}`;
  return 'On track';
}

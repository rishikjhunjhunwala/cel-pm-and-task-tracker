import { dates, stateLabel } from '../lib/format';
import type { Task } from '../lib/data';
import { metrics, rules } from '../lib/shared';
import { WINDOWS } from '../lib/format';

export type Tone = 'red' | 'amber' | 'green' | 'grey';

/** Label and colour of a task's state. Colour is always paired with the text label. */
export function stateOf(task: Task, today: string): { label: string; tone: Tone } {
  const open = task.status === 'open' || task.status === 'in_progress' || task.status === 'waiting';
  if (open && !task.owner) return { label: 'Unassigned', tone: 'red' };
  const label = stateLabel(task, today);
  if (task.status === 'done' || task.status === 'waiting') return { label, tone: 'grey' };
  if (!open) return { label: task.status === 'closed' ? 'Closed' : 'Dropped', tone: 'grey' };
  if (metrics.daysOverdue(task, today) > 0) return { label, tone: 'red' };
  if (rules.isTargetPassed(task, today)) return { label, tone: 'amber' };
  if (metrics.updateStatus(task, today, { windows: WINDOWS } as any) === 'late') return { label, tone: 'amber' };
  const left = dates.diffDays(task.current_target, today);
  return { label, tone: left >= 0 && left <= 7 ? 'amber' : 'green' };
}

export function StateBadge({ task, today }: { task: Task; today: string }) {
  const s = stateOf(task, today);
  return <span className={`badge state ${s.tone}`}>{s.label}</span>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  return <span className={`badge pri ${priority.toLowerCase()}`}>{priority}</span>;
}

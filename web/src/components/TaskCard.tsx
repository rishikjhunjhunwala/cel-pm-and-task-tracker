import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { dates } from '../lib/format';
import type { Task } from '../lib/data';
import { PriorityBadge, StateBadge } from './StateBadge';
import { SourceTag } from './SourceTag';

export function nextActionText(t: Task, today: string): string {
  if (!t.next_action) return 'No next action yet';
  const late = t.next_action_date < today;
  return `${t.next_action} · ${late ? 'was due' : 'by'} ${dates.fmtShort(t.next_action_date)}`;
}

export function latestText(t: Task): string {
  return t.latest_update ? `Owner ${dates.fmtShort(t.last_updated || t.latest_update_at)}: ${t.latest_update}` : 'No update yet';
}

/** Phone list item. `mode` picks owner view (next action) or assigner view (owner, latest update). */
export function TaskCard({ task, today, mode, actions }: { task: Task; today: string; mode: 'owner' | 'assigner'; actions?: ReactNode }) {
  return (
    <article className="tcard">
      <div className="row">
        <PriorityBadge priority={task.priority} />
        <StateBadge task={task} today={today} />
      </div>
      <h3>
        <Link to={`/t/${task.code}`}>{task.title}</Link>
      </h3>
      <p className="muted small">
        {task.code} · {task.categoryName} · Target {dates.fmt(task.current_target)} <SourceTag task={task} />
      </p>
      {mode === 'owner' ? (
        <p className="small">Next: {nextActionText(task, today)}</p>
      ) : (
        <>
          <p className="small">Owner: {task.ownerName || 'Unassigned'}</p>
          <p className="small muted">{latestText(task)}</p>
        </>
      )}
      {actions && <div className="row actions">{actions}</div>}
    </article>
  );
}

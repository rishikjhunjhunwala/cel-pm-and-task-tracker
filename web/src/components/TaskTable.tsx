import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { dates } from '../lib/format';
import type { Settings, Task } from '../lib/data';
import { PriorityBadge, StateBadge } from './StateBadge';
import { SourceTag } from './SourceTag';
import { latestText, nextActionText } from './TaskCard';

/** PC list. Owner view: rank, task, next action. Assigner view: owner, latest update, actions.
 * `support`: tasks the user supports (no rank; the owner is shown with the category). */
export function TaskTable({ tasks, today, mode, settings, actions, support }: { tasks: Task[]; today: string; mode: 'owner' | 'assigner'; settings: Settings; actions?: (t: Task) => ReactNode; support?: boolean }) {
  const owner = mode === 'owner';
  return (
    <table className="ttable">
      <thead>
        <tr>
          {owner && <th>#</th>}
          <th>Task</th>
          {owner ? <th>Category · Area</th> : <th>Owner</th>}
          <th>Pri</th>
          <th>Target</th>
          <th>State</th>
          <th>{owner ? 'Next action' : 'Latest update'}</th>
          {actions && <th />}
        </tr>
      </thead>
      <tbody>
        {tasks.map((t) => (
          <tr key={t.id}>
            {owner && <td>{support ? '' : t.rank || ''}</td>}
            <td>
              <Link to={`/t/${t.code}`}>{t.title}</Link>
              <div className="muted small">
                {t.code} <SourceTag task={t} /> {support && <span className="tag">Support</span>}
              </div>
            </td>
            <td>
              {owner ? `${t.categoryName} · ${t.areaName}` : t.ownerName || 'Unassigned'}
              {owner && support && <div className="muted small">Owner: {t.ownerName || 'Unassigned'}</div>}
            </td>
            <td>
              <PriorityBadge priority={t.priority} />
            </td>
            <td>{dates.fmt(t.current_target)}</td>
            <td>
              <StateBadge task={t} today={today} settings={settings} />
            </td>
            <td>{owner ? nextActionText(t, today) : latestText(t)}</td>
            {actions && <td className="row actions">{actions(t)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

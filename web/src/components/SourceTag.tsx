import { dates } from '../lib/format';
import type { Task } from '../lib/data';

/** "AGREED IN REVIEW 16-DEC" (green) and "changed ×n" (amber) tags of a task row. */
export function SourceTag({ task }: { task: Task }) {
  const when = task.latest_update_at || task.last_updated;
  return (
    <>
      {task.next_action_source === 'review' && (
        <span className="tag green">AGREED IN REVIEW{when ? ` ${dates.fmtShort(when).toUpperCase()}` : ''}</span>
      )}
      {task.target_changes > 0 && <span className="tag amber">changed ×{task.target_changes}</span>}
    </>
  );
}

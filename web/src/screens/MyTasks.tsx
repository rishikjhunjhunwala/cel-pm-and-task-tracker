import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chips } from '../components/Chips';
import { TaskCard } from '../components/TaskCard';
import { TaskTable } from '../components/TaskTable';
import { fetchMyNextActions, fetchSettings, fetchTasks, OPEN_FILTER, type Task } from '../lib/data';
import { useAuth } from '../lib/auth';
import { dates } from '../lib/format';
import { useLoad, useWide } from '../lib/hooks';
import { metrics, sortForReview, todayNow, weekStart } from '../lib/shared';
import { matches } from './search';

export function MyTasks() {
  const { user } = useAuth();
  const wide = useWide();
  const today = todayNow();
  const [chip, setChip] = useState('all');
  const [q, setQ] = useState('');
  const { data, error } = useLoad(async () => {
    const [settings, tasks, supported, nas] = await Promise.all([
      fetchSettings(),
      fetchTasks(`owner = "${user!.id}" && ${OPEN_FILTER}`),
      // Spec §3: tasks they own or support. Support tasks are listed apart and are not in the
      // user's own counts or Active five (ranks are per owner, Rule 8.8).
      fetchTasks(`support ?= "${user!.id}" && owner != "${user!.id}" && ${OPEN_FILTER}`),
      fetchMyNextActions(user!.id, weekStart(todayNow())),
    ]);
    return { settings, tasks, supported, nas };
  }, [user?.id]);

  const view = useMemo(() => {
    if (!data) return null;
    const { settings, tasks } = data;
    const tests: Record<string, (t: Task) => boolean> = {
      overdue: (t) => metrics.daysOverdue(t, today) > 0,
      // Overdue tasks have their own chip; "Update due" is for the rest that need an update now.
      due: (t) => metrics.daysOverdue(t, today) === 0 && metrics.updateStatus(t, today, settings) !== 'on_time' && t.status !== 'done',
      active: (t) => t.rank > 0 && t.rank <= settings.active_count,
      all: () => true,
    };
    const count = (k: string) => tasks.filter(tests[k]).length;
    const chips = [
      { key: 'overdue', label: 'Overdue', count: count('overdue') },
      { key: 'due', label: 'Update due', count: count('due') },
      { key: 'active', label: 'Active', count: count('active') },
      { key: 'all', label: 'All', count: tasks.length },
    ];
    const shown = sortForReview(tasks.filter(tests[chip]).filter((t) => matches(t, q)), today, settings);
    const supported = sortForReview(data.supported.filter((t) => matches(t, q)), today, settings);
    return { chips, shown, supported, settings };
  }, [data, chip, q, today]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data || !view) return <p className="muted">Loading…</p>;

  const week = metrics.commitmentKept(data.nas, weekStart(today), today);
  const next = data.nas.filter((n) => n.outcome === 'pending' && n.due >= today).slice(0, 3);

  return (
    <section>
      <div className="head">
        <div>
          <h1>My tasks</h1>
          <p className="muted small">{user?.name} · {dates.fmt(today)}</p>
        </div>
        <Link className="btn primary" to="/new">+ New task</Link>
      </div>
      <Chips chips={view.chips} active={chip} onPick={setChip} />
      <input className="search" type="search" placeholder="Search code, title, PR/PO no. or tag" aria-label="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className={wide ? 'with-panel' : ''}>
        <div>
          {view.shown.length === 0 && <p className="muted">No tasks here.</p>}
          {wide ? (
            view.shown.length > 0 && <TaskTable tasks={view.shown} today={today} mode="owner" settings={view.settings} />
          ) : (
            view.shown.map((t) => <TaskCard key={t.id} task={t} today={today} mode="owner" settings={view.settings} />)
          )}
          {view.supported.length > 0 && (
            <section aria-labelledby="supported-h">
              <h2 id="supported-h">Tasks I support</h2>
              {wide ? (
                <TaskTable tasks={view.supported} today={today} mode="owner" settings={view.settings} support />
              ) : (
                view.supported.map((t) => <TaskCard key={t.id} task={t} today={today} mode="owner" settings={view.settings} support />)
              )}
            </section>
          )}
        </div>
        {wide && (
          <aside className="panel" aria-label="My commitments">
            <h2>My commitments</h2>
            <p>
              {week.pct === null ? 'Nothing due yet this week' : `${week.pct}% kept this week (${week.kept} of ${week.due})`}
            </p>
            {next.length > 0 && <p className="eyebrow">DUE NEXT</p>}
            <ul className="plain">
              {next.map((n) => (
                <li key={n.id}>{dates.fmtShort(n.due)} · {n.text}</li>
              ))}
            </ul>
            <p className="muted small">Sorted: overdue → update late → due in 7 days → on track → waiting; P1 first within each.</p>
          </aside>
        )}
      </div>
    </section>
  );
}

import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Chips } from '../components/Chips';
import { TaskCard } from '../components/TaskCard';
import { TaskTable } from '../components/TaskTable';
import { fetchSettings, fetchTasks, OPEN_FILTER, type Task } from '../lib/data';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLoad, useWide } from '../lib/hooks';
import { metrics, rules, sortForReview, todayNow } from '../lib/shared';
import { matches } from './search';

const isOpen = (t: Task) => t.status === 'open' || t.status === 'in_progress' || t.status === 'waiting';

export function AssignedByMe() {
  const { user } = useAuth();
  const wide = useWide();
  const today = todayNow();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [chip, setChip] = useState('all');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const { data, error, reload } = useLoad(async () => {
    const [settings, tasks] = await Promise.all([fetchSettings(), fetchTasks(`assigner = "${user!.id}" && ${OPEN_FILTER}`)]);
    return { settings, tasks };
  }, [user?.id]);

  const view = useMemo(() => {
    if (!data) return null;
    const { settings, tasks } = data;
    const tests: Record<string, (t: Task) => boolean> = {
      verify: (t) => t.status === 'done',
      overdue: (t) => metrics.daysOverdue(t, today) > 0,
      passed: (t) => rules.isTargetPassed(t, today),
      late: (t) => isOpen(t) && !!t.owner && metrics.updateStatus(t, today, settings) === 'late',
      unassigned: (t) => isOpen(t) && !t.owner,
      all: () => true,
    };
    const labels: [string, string][] = [['verify', 'To verify'], ['overdue', 'Overdue'], ['passed', 'Target passed'], ['late', 'Update late'], ['unassigned', 'Unassigned'], ['all', 'All']];
    const chips = labels.map(([key, label]) => ({ key, label, count: tasks.filter(tests[key]).length }));
    return { chips, tests, shown: sortForReview(tasks.filter(tests[chip]).filter((t) => matches(t, q)), today, settings) };
  }, [data, chip, q, today]);

  async function act(t: Task, path: string, done: string) {
    setMsg('');
    try {
      await api.post(`/api/tt/tasks/${t.id}/${path}`, {});
      setMsg(`${t.code}: ${done}`);
      reload();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Not saved – check connection and try again');
    }
  }

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data || !view) return <p className="muted">Loading…</p>;
  const settings = data.settings;

  const actions = (t: Task) => (
    <>
      {t.status === 'done' && (
        <>
          <button className="primary sm" onClick={() => act(t, 'close', 'closed')}>Close</button>
          <button className="sm" onClick={() => act(t, 'send-back', 'sent back')}>Send back</button>
        </>
      )}
      {isOpen(t) && t.owner && metrics.updateStatus(t, today, settings) === 'late' && (
        <button className="sm" onClick={() => act(t, 'remind', 'reminder sent')}>Send reminder</button>
      )}
      {rules.isTargetPassed(t, today) && <Link className="btn sm" to={`/t/${t.code}?do=target`}>Change target date</Link>}
      {isOpen(t) && !t.owner && <Link className="btn sm" to={`/t/${t.code}?do=owner`}>Give new owner</Link>}
      {(rules.isTargetPassed(t, today) || (isOpen(t) && !t.owner)) && (
        <>
          <Link className="btn sm" to={`/t/${t.code}?do=remark`}>Add remark</Link>
          <Link className="btn sm" to={`/t/${t.code}?do=drop`}>Drop</Link>
        </>
      )}
      <Link className="btn sm" to={`/t/${t.code}`}>Open</Link>
    </>
  );

  return (
    <section>
      <div className="head">
        <div>
          <h1>Assigned by me</h1>
          <p className="muted small">Tasks you gave to others</p>
        </div>
        <Link className="btn primary" to="/new">+ New task</Link>
      </div>
      {notice && <p className="hint" role="status">{notice}</p>}
      {msg && <p className="hint" role="status">{msg}</p>}
      <Chips chips={view.chips} active={chip} onPick={setChip} />
      <input className="search" type="search" placeholder="Search code, title, PR/PO no. or tag" aria-label="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} />
      {view.shown.length === 0 && <p className="muted">No tasks here.</p>}
      {wide ? (
        view.shown.length > 0 && <TaskTable tasks={view.shown} today={today} mode="assigner" settings={settings} actions={actions} />
      ) : (
        view.shown.map((t) => <TaskCard key={t.id} task={t} today={today} mode="assigner" settings={settings} actions={actions(t)} />)
      )}
    </section>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DropForm, EditTaskForm, ReassignForm, RemarkForm, ReopenForm, TargetChangeForm } from '../components/ActionForms';
import { History } from '../components/History';
import { PriorityBadge, StateBadge } from '../components/StateBadge';
import { useAuth } from '../lib/auth';
import { fetchAttachments, fetchHistory, fetchSettings, fetchTaskByCode, fetchUsers } from '../lib/data';
import { dates } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { todayNow } from '../lib/shared';

export function TaskDetail() {
  const code = useParams().code!;
  const { user } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState(params.get('do') ?? '');
  const today = todayNow();
  const { data, error, reload } = useLoad(async () => {
    const task = await fetchTaskByCode(code);
    const [settings, history, users, files] = await Promise.all([fetchSettings(), fetchHistory(task.id), fetchUsers(), fetchAttachments(task.id)]);
    return { task, settings, history, users, files };
  }, [code]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { task, settings, history, users, files } = data;
  const names = Object.fromEntries(users.map((u) => [u.id, u.name]));
  const open = task.status === 'open' || task.status === 'in_progress' || task.status === 'waiting';
  const isAssigner = user?.id === task.assigner;
  const canUpdate = open && !!user && (user.id === task.owner || task.support.includes(user.id));
  const isAdmin = user?.role === 'admin';
  const canReassign = open && !task.owner && (isAssigner || isAdmin);
  const canManage = (open || task.status === 'done') && (isAssigner || isAdmin); // drop, edit
  const canRemark = (open || task.status === 'done') && isAssigner;
  const canReopen = task.status === 'closed' && (isAssigner || isAdmin);
  const marked = history.nextActions.filter((n) => n.outcome === 'kept' || n.outcome === 'not_kept');
  const kept = marked.filter((n) => n.outcome === 'kept').length;
  const close = () => { setForm(''); setParams({}); };
  const done = () => { close(); reload(); };

  return (
    <section>
      <p className="small"><button className="linkish" onClick={() => nav(-1)}>← Back</button></p>
      <div className="row">
        <PriorityBadge priority={task.priority} />
        <StateBadge task={task} today={today} settings={settings} />
        <span className="muted small">{task.code}</span>
      </div>
      <h1>{task.title}</h1>
      <div className="row actions">
        {canUpdate && <Link className="btn primary" to={`/t/${task.code}/update`}>Update task</Link>}
        {open && isAssigner && <button onClick={() => setForm('target')}>Change target date</button>}
        {canReassign && <button onClick={() => setForm('owner')}>Give new owner</button>}
        {canManage && <button onClick={() => setForm('edit')}>Edit task</button>}
        {canRemark && <button onClick={() => setForm('remark')}>Add remark</button>}
        {canManage && <button onClick={() => setForm('drop')}>Drop task</button>}
        {canReopen && <button onClick={() => setForm('reopen')}>Reopen task</button>}
      </div>
      {form === 'target' && isAssigner && <TargetChangeForm task={task} settings={settings} onDone={done} onCancel={close} />}
      {form === 'owner' && canReassign && <ReassignForm task={task} users={users} onDone={done} onCancel={close} />}
      {form === 'edit' && canManage && <EditTaskForm task={task} users={users} onDone={done} onCancel={close} />}
      {form === 'remark' && canRemark && <RemarkForm task={task} onDone={done} onCancel={close} />}
      {form === 'drop' && canManage && <DropForm task={task} onDone={done} onCancel={close} />}
      {form === 'reopen' && canReopen && <ReopenForm task={task} onDone={done} onCancel={close} />}

      <dl className="details">
        <dt>Owner</dt><dd>{task.ownerName || 'Unassigned'}</dd>
        <dt>Assigned by</dt><dd>{task.assignerName} · {dates.fmtShort(task.created)}</dd>
        <dt>Target</dt>
        <dd>
          {dates.fmt(task.current_target)}
          {task.original_target !== task.current_target && <span className="muted"> <s>{dates.fmtShort(task.original_target)}</s></span>}
        </dd>
        <dt>Category</dt><dd>{task.categoryName}</dd>
        <dt>Area</dt><dd>{task.areaName}</dd>
        <dt>Support</dt><dd>{task.support.map((id) => names[id]).filter(Boolean).join(', ') || '—'}</dd>
      </dl>

      <h2>Done means</h2>
      <p>{task.done_means}</p>
      <h2>Commitments kept</h2>
      <p>{marked.length ? `${kept} of ${marked.length}` : 'None marked yet'}</p>
      <h2>Attachments</h2>
      {files.length === 0 ? <p className="muted">None</p> : (
        <ul className="plain">
          {files.map((f) => <li key={f.id}><a href={f.url} target="_blank" rel="noreferrer">{f.name}</a></li>)}
        </ul>
      )}
      <h2>History</h2>
      <History task={task} events={history.events} nextActions={history.nextActions} names={names} />
    </section>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { TargetChangeForm } from '../components/ActionForms';
import { NewTaskForm } from '../components/NewTaskForm';
import { PriorityBadge } from '../components/StateBadge';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  fetchOptions, fetchSettings, fetchTasks, fetchUsers, istDate, type NextActionRow, type Settings, type Task, type UserRef,
} from '../lib/data';
import { dates } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { pb } from '../lib/pb';
import {
  closeReview, deletePreset, EMPTY_FILTERS, fetchOpenReview, fetchPresets, fetchTargetChanges, postEntry, savePreset, startReview,
  type EntryInput, type Preset, type Review, type ReviewFilters, type TargetChange,
} from '../lib/reviews';
import { metrics, rules, sortForReview, todayNow } from '../lib/shared';

const NA_WEEKS_DAYS = 27; // 4 weeks including today

function taskFilter(f: ReviewFilters): string {
  const statuses = ['open', 'in_progress', ...(f.includeWaiting ? ['waiting'] : []), ...(f.includeDone ? ['done'] : [])];
  const q = ['owner != ""', `(${statuses.map((s) => `status = "${s}"`).join(' || ')})`];
  if (f.departments.length) q.push(`(${f.departments.map((d) => `owner_department = "${d}"`).join(' || ')})`);
  if (f.category) q.push(`category = "${f.category}"`);
  if (f.priority) q.push(`priority = "${f.priority}"`);
  if (f.assigner) q.push(`assigner = "${f.assigner}"`);
  return q.join(' && ');
}

interface Data {
  tasks: Task[];
  nextActions: NextActionRow[];
  changes: Record<string, TargetChange>;
}

async function loadList(f: ReviewFilters, from: string): Promise<Data> {
  const [tasks, nas, changes] = await Promise.all([
    fetchTasks(taskFilter(f)),
    pb.collection('next_actions').getFullList({ filter: pb.filter('due >= {:f} || outcome = "pending"', { f: from }), sort: '-due' }),
    fetchTargetChanges(),
  ]);
  const nextActions = nas.map((n: any) => ({
    id: n.id, text: n.text, due: String(n.due).slice(0, 10), source: n.source, outcome: n.outcome, created: n.created, owner: n.owner, task: n.task,
  }));
  return { tasks, nextActions: nextActions as any, changes };
}

interface Draft {
  remark: string;
  nextAction: string;
  date: string;
  priority: string;
  rank: string;
  commitment: '' | 'kept' | 'not_kept';
}

interface RowCtx {
  review: Review;
  settings: Settings;
  today: string;
  userId: string;
  deptName: (id: string) => string;
  nasOf: (taskId: string) => NextActionRow[];
  change?: TargetChange;
  onSaved: () => void;
  onTarget: (t: Task) => void;
}

export function ReviewRow({ task, ctx }: { task: Task; ctx: RowCtx }) {
  const { today, settings } = ctx;
  const blankDraft = (): Draft => ({ remark: '', nextAction: '', date: '', priority: task.priority, rank: String(task.rank_override || ''), commitment: '' });
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  const nas = ctx.nasOf(task.id);
  const reviewNa = nas.find((n) => n.source === 'review' && n.outcome === 'pending');
  const agreed = task.next_action_source === 'review' && !!reviewNa;
  const last = nas.find((n) => n.outcome === 'kept' || n.outcome === 'not_kept') ?? nas.find((n) => n.outcome === 'pending' && n.source !== 'review');
  const over = metrics.daysOverdue(task, today);
  const left = dates.diffDays(task.current_target, today);
  const changed = task.target_changes > 0;
  const changedInReview = changed && !!ctx.change?.review;
  const cap = rules.nextActionCap({ ...task, priority: draft.priority as Task['priority'] }, today, settings);
  const rankChanged = draft.rank !== String(task.rank_override || '');
  const dirty = !!(draft.remark.trim() || draft.nextAction.trim() || draft.date || draft.priority !== task.priority || rankChanged);
  // §12.7: before a new next action replaces one whose date has come, ask "kept or not?".
  const pending = nas.find((n) => n.outcome === 'pending');
  const askKept = !!pending && rules.needsCommitmentMark(task, pending, today);
  const newNext = !!(draft.nextAction.trim() || draft.date);
  const missingMark = askKept && newNext && !draft.commitment;

  async function save() {
    setErrors({});
    setBanner('');
    setBusy(true);
    const input: EntryInput = { taskId: task.id };
    if (draft.remark.trim()) input.remark = draft.remark;
    if (draft.nextAction.trim() || draft.date) {
      input.nextAction = draft.nextAction;
      input.nextActionDate = draft.date;
      if (draft.commitment) input.commitment = draft.commitment;
    }
    if (draft.priority !== task.priority) input.priority = draft.priority;
    if (rankChanged) input.rankOverride = Number(draft.rank || 0);
    try {
      await postEntry(ctx.review.id, input);
      setDraft(blankDraft());
      ctx.onSaved();
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        if (!Object.keys(e.fields).length) setBanner(e.message);
      } else setBanner('Not saved – check connection and try again');
    } finally {
      setBusy(false);
    }
  }

  const reviewTag = agreed ? `Review ${dates.fmtShort(istDate(reviewNa!.created))}` : '';
  return (
    <tr className={agreed ? 'rv-green' : ''} data-code={task.code}>
      <td>{task.rank || '–'}</td>
      <td>
        <Link to={`/t/${task.code}`} target="_blank" rel="noreferrer"><strong>{task.title}</strong></Link>
        <div className="muted small">{task.code} {reviewTag && <span className="tag green">{reviewTag}</span>}</div>
      </td>
      <td>{task.ownerName}<div className="muted small">{ctx.deptName(task.owner)}</div></td>
      <td>{task.categoryName}<div><PriorityBadge priority={task.priority} /></div></td>
      <td className={changed ? (changedInReview ? 'rv-amber' : 'rv-amber-outline') : ''}>
        {changedInReview && ctx.change?.old ? <s>{dates.fmt(ctx.change.old)}</s> : null} {dates.fmt(task.current_target)}
        {changed && task.original_target !== task.current_target && <div className="muted small">Original {dates.fmt(task.original_target)}</div>}
        {changed && (
          <span className="tag amber">
            {changedInReview ? 'Review' : 'Assigner'} {ctx.change ? dates.fmtShort(ctx.change.date) : ''} · change {task.target_changes}
          </span>
        )}
      </td>
      <td>
        {task.status === 'done' ? <span className="tag">Done · verify</span> : over > 0 ? (
          <><span className="tag red">{dates.signedDays(over)} overdue</span><div className="muted small">vs original target</div></>
        ) : left === 0 ? 'Due today' : <>{dates.signedDays(-left)} days<div className="muted small">to current target</div></>}
      </td>
      <td>
        {last ? (
          <>
            {last.text}
            <div className="muted small">by {dates.fmtShort(last.due)}</div>
            {last.outcome === 'kept' && <span className="tag green">✓ Kept</span>}
            {last.outcome === 'not_kept' && <span className="tag red">✕ Not kept</span>}
            {last.outcome === 'pending' && <span className="tag">Pending</span>}
          </>
        ) : <span className="muted">–</span>}
      </td>
      <td>
        {task.latest_update || <span className="muted">–</span>}
        {task.latest_update_at && <div className="muted small">{dates.fmt(task.latest_update_at)}</div>}
      </td>
      <td>
        <textarea rows={2} aria-label="Review remark" value={draft.remark} onChange={(e) => set({ remark: e.target.value })} />
      </td>
      <td>
        {agreed && <div className="small"><strong>Agreed:</strong> {task.next_action}</div>}
        {askKept && (
          <fieldset className="small">
            <legend>Previous next action ({dates.fmtShort(pending!.due)}) kept?</legend>
            <label className="radio"><input type="radio" name={`kept-${task.id}`} checked={draft.commitment === 'kept'} onChange={() => set({ commitment: 'kept' })} /> Kept</label>
            <label className="radio"><input type="radio" name={`kept-${task.id}`} checked={draft.commitment === 'not_kept'} onChange={() => set({ commitment: 'not_kept' })} /> Not kept</label>
          </fieldset>
        )}
        {errors.commitment && <p className="error small">{errors.commitment}</p>}
        <input aria-label="Agreed next action" value={draft.nextAction} onChange={(e) => set({ nextAction: e.target.value })} />
        {errors.nextAction && <p className="error small">{errors.nextAction}</p>}
      </td>
      <td>
        <input type="date" aria-label="Agreed next action date" value={draft.date} min={today} max={cap} onChange={(e) => set({ date: e.target.value })} />
        <div className="muted small">by {dates.fmtShort(cap)}</div>
        {errors.nextActionDate && <p className="error small">{errors.nextActionDate}</p>}
      </td>
      <td>
        {task.assigner === ctx.userId && task.status !== 'done' && (
          <button className="sm" onClick={() => ctx.onTarget(task)}>Change target date</button>
        )}
      </td>
      <td>
        <select aria-label="Priority override" value={draft.priority} onChange={(e) => set({ priority: e.target.value })}>
          <option>P1</option><option>P2</option><option>P3</option>
        </select>
        <input type="number" min={0} max={99} aria-label="Rank override" placeholder="Rank" value={draft.rank} onChange={(e) => set({ rank: e.target.value })} />
        <button className="primary sm" disabled={busy || !dirty || missingMark} onClick={() => void save()}>Save entry</button>
        {missingMark && <p className="muted small">Mark the previous next action kept or not kept first.</p>}
        {banner && <p className="error small" role="alert">{banner}</p>}
        {(errors.priority || errors.rankOverride || errors.entry || errors.actor) && <p className="error small">{errors.priority || errors.rankOverride || errors.entry || errors.actor}</p>}
      </td>
    </tr>
  );
}

const HEAD = ['Rank', 'ID · Title', 'Owner · Department', 'Category · Priority', 'Target date', 'Overdue / due in', 'Last committed action', 'Latest update',
  'Review remark', 'Agreed next action', 'Agreed next action date', 'Change target date', 'Priority / Rank override'];

export function ReviewMeeting() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const startDepartments = (params.get('departments') ?? '').split(',').filter(Boolean); // from the dashboard's Start review
  const today = todayNow();
  const [filters, setFilters] = useState<ReviewFilters>(EMPTY_FILTERS);
  const [review, setReview] = useState<Review | null>(null);
  const [ready, setReady] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [presetId, setPresetId] = useState('');
  const [presetName, setPresetName] = useState('');
  const [targetTask, setTargetTask] = useState<Task | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const isHod = user?.role === 'hod';

  const base = useLoad(async () => {
    const [settings, users, categories, areas, presets, open, depts] = await Promise.all([
      fetchSettings(), fetchUsers(), fetchOptions('categories'), fetchOptions('areas'), fetchPresets(user!.id), fetchOpenReview(user!.id),
      pb.collection('departments').getFullList({ sort: 'name' }),
    ]);
    return { settings, users, categories, areas, presets, open, depts: depts.map((d: any) => ({ id: d.id as string, name: d.name as string })) };
  }, [user?.id]);

  useEffect(() => {
    if (!base.data || ready) return;
    if (base.data.open) {
      setReview(base.data.open);
      setFilters(base.data.open.filters);
    } else if (isHod) setFilters((f) => ({ ...f, departments: [user!.department] }));
    else if (startDepartments.length) setFilters((f) => ({ ...f, departments: startDepartments }));
    setReady(true);
  }, [base.data, ready, isHod, user]);

  const listKey = JSON.stringify({ ...filters, absent: 0 });
  const list = useLoad(() => loadList(filters, dates.addDays(today, -NA_WEEKS_DAYS)), [listKey, ready]);

  const view = useMemo(() => {
    if (!base.data || !list.data) return null;
    const { settings, users } = base.data;
    const owners = new Map<string, string>();
    list.data.tasks.forEach((t) => owners.set(t.owner, t.ownerName));
    const candidates = [...owners].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const shown = sortForReview(list.data.tasks.filter((t) => !filters.absent.includes(t.owner)), today, settings);
    const byTask: Record<string, NextActionRow[]> = {};
    (list.data.nextActions as any[]).forEach((n) => (byTask[n.task] ||= []).push(n));
    const userDept = Object.fromEntries(users.map((u: UserRef) => [u.id, u.department]));
    return { candidates, shown, byTask, userDept };
  }, [base.data, list.data, filters.absent, today]);

  if (base.error) return <p className="error" role="alert">{base.error}</p>;
  if (!base.data || !ready) return <p className="muted">Loading…</p>;
  const { settings, users, categories, areas, presets, depts } = base.data;
  const deptsShown = isHod ? depts.filter((d) => d.id === user!.department) : depts;
  const patch = (p: Partial<ReviewFilters>) => setFilters((f) => ({ ...f, ...p }));
  const presentIds = view ? view.candidates.filter((c) => !filters.absent.includes(c.id)).map((c) => c.id) : [];
  const deptName = (ownerId: string) => depts.find((d) => d.id === view?.userDept[ownerId])?.name ?? '';

  const fail = (e: unknown) => setErr(e instanceof ApiError ? e.message : 'Not saved – check connection and try again');
  const loadPreset = () => {
    const p = presets.find((x) => x.id === presetId);
    if (!p) return;
    setFilters(p.filters);
    setPresetName(p.name);
    setMsg(`Preset "${p.name}" loaded`);
  };
  async function doSavePreset() {
    setErr('');
    const existing = presets.find((p) => p.name === presetName.trim());
    try {
      await savePreset(presetName.trim(), filters, existing?.id);
      setMsg(`Preset "${presetName.trim()}" saved`);
      base.reload();
    } catch (e) { fail(e); }
  }
  async function doDeletePreset() {
    setErr('');
    try {
      await deletePreset(presetId);
      setPresetId('');
      setMsg('Preset deleted');
      base.reload();
    } catch (e) { fail(e); }
  }
  async function doStart() {
    setErr('');
    try {
      setReview(await startReview(filters, presentIds, presetName.trim()));
    } catch (e) { fail(e); }
  }
  async function doClose() {
    setErr('');
    try {
      await closeReview(review!.id, filters, presentIds);
      nav(`/minutes/${review!.id}`, { state: { notice: 'Review closed. Minutes saved; summaries emailed to the owners discussed.' } });
    } catch (e) { fail(e); }
  }

  const ctxFor = (t: Task): RowCtx => ({
    review: review!, settings, today, userId: user!.id, deptName, nasOf: (id) => view?.byTask[id] ?? [],
    change: list.data?.changes[t.id], onSaved: list.reload, onTarget: setTargetTask,
  });

  const strip = (ownerId: string, name: string) => {
    const mine = view!.shown.filter((t) => t.owner === ownerId);
    const nas = (list.data!.nextActions as any[]).filter((n) => n.owner === ownerId);
    const kept = metrics.commitmentKept(nas, dates.addDays(today, -NA_WEEKS_DAYS), today);
    return (
      <p className="strip" key={ownerId}>
        <strong>{name}</strong> · {mine.length} open · {mine.filter((t) => metrics.daysOverdue(t, today) > 0).length} overdue ·{' '}
        {mine.filter((t) => metrics.updateStatus(t, today, settings) === 'late').length} update late · kept {kept.pct === null ? '–' : `${kept.pct}%`} (4 wk)
      </p>
    );
  };

  const table = (rows: Task[]) => (
    <div className="scrollx">
      <table className="ttable review">
        <thead><tr>{HEAD.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((t) => <ReviewRow key={t.id} task={t} ctx={ctxFor(t)} />)}</tbody>
      </table>
    </div>
  );

  return (
    <section className="review-page">
      <div className="head">
        <div>
          <h1>Review meeting</h1>
          <p className="muted small">
            {review ? `Review in progress since ${dates.fmt(review.started)} · chair ${user!.name}` : 'Set the filters, tick who is present, then start the review.'}
          </p>
        </div>
        <div className="row no-print">
          {!review && <button className="primary" onClick={() => void doStart()}>Start review</button>}
          {review && !newTask && <button onClick={() => { setMsg(''); setNewTask(true); }}>+ New task</button>}
          {review && !confirmClose && <button className="primary" onClick={() => setConfirmClose(true)}>Close review</button>}
        </div>
      </div>
      {msg && <p className="hint" role="status">{msg}</p>}
      {err && <p className="error banner" role="alert">{err}</p>}
      {confirmClose && (
        <div className="panel" role="dialog" aria-label="Close review">
          <p>Close this review? The minutes are saved and a summary is emailed to every owner whose tasks were discussed, including absentees whose tasks changed.</p>
          <div className="row">
            <button className="primary" onClick={() => void doClose()}>Confirm close</button>
            <button onClick={() => setConfirmClose(false)}>Keep reviewing</button>
          </div>
        </div>
      )}

      {newTask && review && (
        <div className="panel" role="dialog" aria-label="New task in this review">
          <h2>New task</h2>
          <p className="muted small">You are the assigner. It is added to this meeting’s minutes and emailed to the owner when you close the review.</p>
          <NewTaskForm
            settings={settings} categories={categories} areas={areas} users={users.filter((u) => u.active)} reviewId={review.id}
            onCreated={(c) => {
              setNewTask(false);
              setMsg(`${c.code} created for ${c.ownerName}.${c.warning ? ' ' + c.warning : ''}`);
              list.reload();
            }}
            cancel={<button type="button" onClick={() => setNewTask(false)}>Cancel</button>}
          />
        </div>
      )}

      <div className="panel filters">
        <div className="row">
          <div className="field">
            <label htmlFor="preset">Preset</label>
            <select id="preset" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              <option value="">Select…</option>
              {presets.map((p: Preset) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <button disabled={!presetId} onClick={loadPreset}>Load preset</button>
          <button disabled={!presetId} onClick={() => void doDeletePreset()}>Delete preset</button>
          <div className="field">
            <label htmlFor="preset-name">Preset name</label>
            <input id="preset-name" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
          </div>
          <button disabled={!presetName.trim()} onClick={() => void doSavePreset()}>Save preset</button>
        </div>
        <fieldset className="field">
          <legend>Departments</legend>
          {deptsShown.map((d) => (
            <label key={d.id} className="radio">
              <input type="checkbox" checked={filters.departments.includes(d.id)}
                onChange={(e) => patch({ departments: e.target.checked ? [...filters.departments, d.id] : filters.departments.filter((x) => x !== d.id) })} />
              {d.name}
            </label>
          ))}
          <span className="muted small">{filters.departments.length ? '' : 'none ticked = all departments'}</span>
        </fieldset>
        <div className="row">
          <div className="field">
            <label htmlFor="f-cat">Category</label>
            <select id="f-cat" value={filters.category} onChange={(e) => patch({ category: e.target.value })}>
              <option value="">All</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-pri">Priority</label>
            <select id="f-pri" value={filters.priority} onChange={(e) => patch({ priority: e.target.value })}>
              <option value="">All</option><option>P1</option><option>P2</option><option>P3</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-asg">Assigner</label>
            <select id="f-asg" value={filters.assigner} onChange={(e) => patch({ assigner: e.target.value })}>
              <option value="">Anyone</option>
              {users.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <label className="radio"><input type="checkbox" checked={filters.includeWaiting} onChange={(e) => patch({ includeWaiting: e.target.checked })} /> Include Waiting</label>
          <label className="radio"><input type="checkbox" checked={filters.includeDone} onChange={(e) => patch({ includeDone: e.target.checked })} /> Include Done</label>
          <label className="radio"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by owner</label>
        </div>
        <fieldset className="field">
          <legend>Owners present</legend>
          {view?.candidates.map((c) => (
            <label key={c.id} className="radio">
              <input type="checkbox" checked={!filters.absent.includes(c.id)}
                onChange={(e) => patch({ absent: e.target.checked ? filters.absent.filter((x) => x !== c.id) : [...filters.absent, c.id] })} />
              {c.name}
            </label>
          ))}
          {view && view.candidates.length === 0 && <span className="muted small">No owners with tasks match these filters.</span>}
        </fieldset>
      </div>

      {list.error && <p className="error" role="alert">{list.error}</p>}
      {review && view && (
        <>
          <div className="strips">{presentIds.map((id) => strip(id, view.candidates.find((c) => c.id === id)!.name))}</div>
          {view.shown.length === 0 && <p className="muted">No tasks match.</p>}
          {grouped
            ? presentIds.filter((id) => view.shown.some((t) => t.owner === id)).map((id) => (
              <div key={id}>
                <h2>{view.candidates.find((c) => c.id === id)!.name}</h2>
                {table(view.shown.filter((t) => t.owner === id))}
              </div>
            ))
            : view.shown.length > 0 && table(view.shown)}
        </>
      )}

      {targetTask && review && (
        <TargetChangeForm task={targetTask} settings={settings} reviewId={review.id}
          onDone={() => { setTargetTask(null); list.reload(); }} onCancel={() => setTargetTask(null)} />
      )}
    </section>
  );
}

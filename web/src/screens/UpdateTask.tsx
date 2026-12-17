import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AttachmentPicker } from '../components/AttachmentPicker';
import { PriorityBadge, StateBadge } from '../components/StateBadge';
import { WindowDatePicker } from '../components/WindowDatePicker';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  fetchAttachments, fetchPendingNextAction, fetchSettings, fetchTaskByCode, uploadAttachment,
  type PendingNextAction, type Settings, type Task,
} from '../lib/data';
import { dates } from '../lib/format';
import { useLoad, useWide } from '../lib/hooks';
import { rules, todayNow } from '../lib/shared';

const NETWORK = 'Not saved – check connection and try again';

export function UpdateTask() {
  const code = useParams().code!;
  const { data, error } = useLoad(async () => {
    const task = await fetchTaskByCode(code);
    const [settings, pending, existing] = await Promise.all([fetchSettings(), fetchPendingNextAction(task.id), fetchAttachments(task.id)]);
    return { task, settings, pending, existing: existing.length };
  }, [code]);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  return <UpdateForm {...data} />;
}

function UpdateForm({ task, settings, pending, existing }: { task: Task; settings: Settings; pending: PendingNextAction | null; existing: number }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const wide = useWide();
  const today = todayNow();
  const isOwner = !!user && user.id === task.owner;
  const mark = rules.needsCommitmentMark(task, pending, today);
  const cap = rules.nextActionCap(task, today, settings);

  const [commitment, setCommitment] = useState('');
  const [latestUpdate, setLatest] = useState('');
  const [nextAction, setNext] = useState('');
  const [nextActionDate, setDate] = useState('');
  const [status, setStatus] = useState(task.status === 'waiting' ? 'waiting' : 'in_progress');
  const [waitingOn, setWaiting] = useState(task.status === 'waiting' ? task.waiting_on : '');
  const [files, setFiles] = useState<File[]>([]);
  const uploaded = useRef(new WeakSet<File>());
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);

  const clear = (field: string) => setServerErrors((e) => (e[field] ? { ...e, [field]: '' } : e));
  const v = rules.validateUpdate(
    task, pending,
    { commitment, latestUpdate, nextAction, nextActionDate, status, waitingOn, attachmentCount: existing + files.length },
    today, settings,
  );
  const clientError = (field: string) => v.errors.find((e) => e.field === field)?.msg ?? '';
  const filled = (s: string) => s.trim() !== '';
  const err = (field: string, show: boolean) => serverErrors[field] || (show ? clientError(field) : '');

  async function save() {
    setBanner('');
    setServerErrors({});
    setBusy(true);
    try {
      for (const f of files) {
        if (uploaded.current.has(f)) continue;
        await uploadAttachment(task.id, user!.id, f);
        uploaded.current.add(f);
      }
      await api.post(`/api/tt/tasks/${task.id}/update`, {
        commitment: mark ? commitment : undefined, latestUpdate, nextAction, nextActionDate, status, waitingOn,
        attachmentCount: existing + files.length,
      });
      nav('/my');
    } catch (e) {
      if (e instanceof ApiError) {
        setServerErrors(e.fields);
        if (!Object.keys(e.fields).length) setBanner(e.message);
      } else {
        setBanner(NETWORK);
      }
    } finally {
      setBusy(false);
    }
  }

  const doneMeans = (
    <>
      <h2>Done means</h2>
      <p>{task.done_means}</p>
    </>
  );

  return (
    <section>
      <p className="small"><Link to="/my">← My tasks</Link> › {task.code}</p>
      <div className="row">
        <PriorityBadge priority={task.priority} />
        <StateBadge task={task} today={today} settings={settings} />
      </div>
      <h1>{task.title}</h1>
      <p className="muted small">{task.code} · Target {dates.fmt(task.current_target)} · {task.categoryName} · {task.areaName}</p>
      {!wide && <details className="done-means"><summary>Done means</summary><p>{task.done_means}</p></details>}

      <div className={wide ? 'with-panel' : ''}>
        <form onSubmit={(e) => { e.preventDefault(); if (v.ok && !busy) void save(); }}>
          {banner && <p className="error banner" role="alert">{banner}</p>}
          {mark && pending && (
            <fieldset className="field">
              <legend className="eyebrow">STEP 1 · LAST COMMITMENT</legend>
              <p>{pending.text} · due {dates.fmtShort(pending.due)}, {dates.diffDays(today, pending.due)} day(s) past</p>
              <label className="radio"><input type="radio" name="commitment" checked={commitment === 'kept'} onChange={() => { setCommitment('kept'); clear('commitment'); }} /> Kept</label>
              <label className="radio"><input type="radio" name="commitment" checked={commitment === 'not_kept'} onChange={() => { setCommitment('not_kept'); clear('commitment'); }} /> <span aria-hidden>✕</span> Not kept</label>
              {serverErrors.commitment && <p className="error small">{serverErrors.commitment}</p>}
            </fieldset>
          )}
          <p className="eyebrow">{mark ? 'STEP 2 · UPDATE' : 'UPDATE'}</p>
          <div className="field">
            <label htmlFor="latest">Latest update – what was done</label>
            <textarea id="latest" rows={3} value={latestUpdate} onChange={(e) => { setLatest(e.target.value); clear('latestUpdate'); }} />
            {err('latestUpdate', filled(latestUpdate)) && <p className="error small">{err('latestUpdate', filled(latestUpdate))}</p>}
          </div>
          <div className="field">
            <label htmlFor="next">Next action</label>
            <textarea id="next" rows={2} value={nextAction} onChange={(e) => { setNext(e.target.value); clear('nextAction'); }} />
            {err('nextAction', filled(nextAction)) && <p className="error small">{err('nextAction', filled(nextAction))}</p>}
          </div>
          <WindowDatePicker
            label="Next action date" value={nextActionDate} min={today} max={cap}
            onChange={(d) => { setDate(d); clear('nextActionDate'); }}
            hint={`${task.priority}: within ${settings.windows[task.priority]} days, by ${dates.fmt(cap)}`}
            error={err('nextActionDate', filled(nextActionDate))}
          />
          <div className="field">
            <label htmlFor="status">Status</label>
            <select id="status" value={status} onChange={(e) => { setStatus(e.target.value); clear('status'); }}>
              <option value="in_progress">In progress</option>
              <option value="waiting">Waiting</option>
              {isOwner && <option value="done">Done</option>}
            </select>
            {serverErrors.status && <p className="error small">{serverErrors.status}</p>}
          </div>
          {status === 'waiting' && (
            <div className="field">
              <label htmlFor="waiting">Waiting on</label>
              <input id="waiting" value={waitingOn} onChange={(e) => { setWaiting(e.target.value); clear('waitingOn'); }} />
              {serverErrors.waitingOn && <p className="error small">{serverErrors.waitingOn}</p>}
            </div>
          )}
          <AttachmentPicker files={files} onChange={(f) => { setFiles(f); clear('evidence'); }} error={err('evidence', status === 'done')} />
          {existing > 0 && <p className="muted small">{existing} file(s) already attached.</p>}
          <div className="row">
            <button className="primary" type="submit" disabled={!v.ok || busy}>Save update</button>
            <Link className="btn" to="/my">Cancel</Link>
          </div>
        </form>
        {wide && <aside className="panel">{doneMeans}</aside>}
      </div>
    </section>
  );
}

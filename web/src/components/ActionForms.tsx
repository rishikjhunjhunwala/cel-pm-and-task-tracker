import { useState } from 'react';
import { api, ApiError } from '../lib/api';
import type { Settings, Task, UserRef } from '../lib/data';
import { dates } from '../lib/format';
import { rules, todayNow } from '../lib/shared';
import { WindowDatePicker } from './WindowDatePicker';

function useSubmit(onDone: () => void) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(path: string, body: unknown) {
    setErrors({});
    setBanner('');
    setBusy(true);
    try {
      await api.post(path, body);
      onDone();
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        if (!Object.keys(e.fields).length) setBanner(e.message);
      } else setBanner('Not saved – check connection and try again');
    } finally {
      setBusy(false);
    }
  }
  return { errors, banner, busy, submit };
}

/** Assigner only (Rule 8.4): new target up to targetChangeCap, with a required remark. */
export function TargetChangeForm({ task, settings, reviewId, onDone, onCancel }: { task: Task; settings: Settings; reviewId?: string; onDone: () => void; onCancel: () => void }) {
  const today = todayNow();
  const cap = rules.targetChangeCap(task, today, settings);
  const [newTarget, setNew] = useState('');
  const [remark, setRemark] = useState('');
  const { errors, banner, busy, submit } = useSubmit(onDone);
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void submit(`/api/tt/tasks/${task.id}/target`, { newTarget, remark, reviewId }); }}>
      <h2>Change target date</h2>
      {banner && <p className="error banner" role="alert">{banner}</p>}
      <p className="muted small">Current target {dates.fmt(task.current_target)}. Overdue still counts from {dates.fmt(task.original_target)}.</p>
      <WindowDatePicker label="New target date" value={newTarget} onChange={setNew} min={today} max={cap} hint={`Max ${settings.max_days} days: by ${dates.fmt(cap)}`} error={errors.newTarget} />
      <div className="field">
        <label htmlFor="remark">Remark (required)</label>
        <textarea id="remark" rows={2} value={remark} onChange={(e) => setRemark(e.target.value)} />
        {errors.remark && <p className="error small">{errors.remark}</p>}
      </div>
      {errors.actor && <p className="error small">{errors.actor}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !newTarget || !remark.trim()}>Save new target</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Assigner or admin: give the task a new owner, with a reason. */
export function ReassignForm({ task, users, onDone, onCancel }: { task: Task; users: UserRef[]; onDone: () => void; onCancel: () => void }) {
  const [ownerId, setOwner] = useState('');
  const [reason, setReason] = useState('');
  const { errors, banner, busy, submit } = useSubmit(onDone);
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void submit(`/api/tt/tasks/${task.id}/reassign`, { ownerId, reason }); }}>
      <h2>Give new owner</h2>
      {banner && <p className="error banner" role="alert">{banner}</p>}
      <div className="field">
        <label htmlFor="new-owner">New owner</label>
        <select id="new-owner" value={ownerId} onChange={(e) => setOwner(e.target.value)}>
          <option value="">Select…</option>
          {users.filter((u) => u.active && u.id !== task.owner).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        {errors.ownerId && <p className="error small">{errors.ownerId}</p>}
      </div>
      <div className="field">
        <label htmlFor="reason">Reason (required)</label>
        <textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        {errors.reason && <p className="error small">{errors.reason}</p>}
      </div>
      <div className="row">
        <button className="primary" disabled={busy || !ownerId || !reason.trim()}>Save new owner</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** One required text field and a confirm button: drop (assigner or admin), assigner remark, reopen. */
function TextActionForm({ title, path, field, label, button, note, onDone, onCancel }: {
  title: string; path: string; field: string; label: string; button: string; note?: string; onDone: () => void; onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const { errors, banner, busy, submit } = useSubmit(onDone);
  const id = `f-${field}`;
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void submit(path, { [field]: text.trim() }); }}>
      <h2>{title}</h2>
      {banner && <p className="error banner" role="alert">{banner}</p>}
      {note && <p className="muted small">{note}</p>}
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <textarea id={id} rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        {errors[field] && <p className="error small">{errors[field]}</p>}
      </div>
      {(errors.actor || errors.status) && <p className="error small">{errors.actor || errors.status}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !text.trim()}>{button}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Assigner or admin (§6, Rule 8.13): the task is kept, marked Dropped, with the reason. */
export const DropForm = ({ task, onDone, onCancel }: { task: Task; onDone: () => void; onCancel: () => void }) => (
  <TextActionForm title="Drop task" path={`/api/tt/tasks/${task.id}/drop`} field="reason" label="Reason for dropping (required)"
    button="Confirm drop" note="The task is kept in the history as Dropped. This cannot be undone." onDone={onDone} onCancel={onCancel} />
);

/** Assigner remark (Rule 8.15). */
export const RemarkForm = ({ task, onDone, onCancel }: { task: Task; onDone: () => void; onCancel: () => void }) => (
  <TextActionForm title="Add remark" path={`/api/tt/tasks/${task.id}/remark`} field="remark" label="Remark (required)"
    button="Save remark" onDone={onDone} onCancel={onCancel} />
);

/** Closed -> In progress, assigner or admin (spec §3). */
export const ReopenForm = ({ task, onDone, onCancel }: { task: Task; onDone: () => void; onCancel: () => void }) => (
  <TextActionForm title="Reopen task" path={`/api/tt/tasks/${task.id}/reopen`} field="reason" label="Reason for reopening (required)"
    button="Confirm reopen" note="The task goes back to In progress and the owner is asked for an update." onDone={onDone} onCancel={onCancel} />
);

/** Assigner or admin: title, done means, priority, support, tags (the owner cannot, Rule 8.7). */
export function EditTaskForm({ task, users, onDone, onCancel }: { task: Task; users: UserRef[]; onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [doneMeans, setDoneMeans] = useState(task.done_means);
  const [priority, setPriority] = useState<string>(task.priority);
  const [support, setSupport] = useState<string[]>(task.support);
  const [tags, setTags] = useState(task.tags.join(', '));
  const { errors, banner, busy, submit } = useSubmit(onDone);
  const people = users.filter((u) => u.id !== task.owner && (u.active || task.support.includes(u.id)) && (!task.restricted || u.manpower_access || u.role === 'admin'));
  const toggle = (id: string, on: boolean) => setSupport((s) => (on ? [...s, id] : s.filter((x) => x !== id)));
  const body = () => ({
    title: title.trim(), doneMeans: doneMeans.trim(), priority, support,
    tags: tags.split(',').map((x) => x.trim()).filter(Boolean),
  });
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void submit(`/api/tt/tasks/${task.id}/edit`, body()); }}>
      <h2>Edit task</h2>
      {banner && <p className="error banner" role="alert">{banner}</p>}
      <div className="field">
        <label htmlFor="e-title">Title</label>
        <input id="e-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        {errors.title && <p className="error small">{errors.title}</p>}
      </div>
      <div className="field">
        <label htmlFor="e-done">What does done mean</label>
        <textarea id="e-done" rows={2} value={doneMeans} onChange={(e) => setDoneMeans(e.target.value)} />
        {errors.doneMeans && <p className="error small">{errors.doneMeans}</p>}
      </div>
      <div className="field">
        <label htmlFor="e-pri">Priority</label>
        <select id="e-pri" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option>P1</option><option>P2</option><option>P3</option>
        </select>
        {errors.priority && <p className="error small">{errors.priority}</p>}
      </div>
      <fieldset className="field">
        <legend>Support</legend>
        {people.map((u) => (
          <label key={u.id} className="radio">
            <input type="checkbox" checked={support.includes(u.id)} onChange={(e) => toggle(u.id, e.target.checked)} /> {u.name}
          </label>
        ))}
        {errors.support && <p className="error small">{errors.support}</p>}
      </fieldset>
      <div className="field">
        <label htmlFor="e-tags">Tags (comma separated)</label>
        <input id="e-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
        {errors.tags && <p className="error small">{errors.tags}</p>}
      </div>
      {(errors.edit || errors.actor || errors.status) && <p className="error small">{errors.edit || errors.actor || errors.status}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !title.trim() || !doneMeans.trim()}>Save changes</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

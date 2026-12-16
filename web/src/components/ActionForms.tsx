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

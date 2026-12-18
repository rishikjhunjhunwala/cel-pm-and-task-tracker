import { useRef, useState } from 'react';
import { WindowDatePicker } from './WindowDatePicker';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fetchOwnerLoad, type Option, type OwnerLoad, type Settings, type UserRef } from '../lib/data';
import { dates } from '../lib/format';
import { rules, todayNow } from '../lib/shared';

export const SOURCES: [string, string][] = [
  ['review', 'Review meeting'], ['breakdown', 'Breakdown'], ['pm_finding', 'PM finding'],
  ['audit', 'Audit'], ['management', 'Management instruction'], ['self', 'Self'],
];

export interface Created {
  code: string;
  ownerName: string;
  /** Load warning text, when the owner already has more open tasks than the limit (Rule 8.9). */
  warning: string;
}

interface Props {
  settings: Settings;
  categories: Option[];
  areas: Option[];
  /** Active users only. */
  users: UserRef[];
  /** Created in this review: source is fixed to Review meeting and the task is in its minutes. */
  reviewId?: string;
  onCreated: (c: Created) => void;
  cancel: React.ReactNode;
}

const warnText = (name: string, n: number, active: number) => `${name} has ${n} open tasks (${active} active). You can still assign.`;

export function NewTaskForm({ settings, categories, areas, users, reviewId, onCreated, cancel }: Props) {
  const { user } = useAuth();
  const today = todayNow();
  const [f, setF] = useState({
    title: '', category: '', area: '', owner: '', source: reviewId ? 'review' : '', priority: '', target: '', doneMeans: '', tags: '',
  });
  const [support, setSupport] = useState<string[]>([]);
  const [load, setLoad] = useState<OwnerLoad | 'error' | null>(null);
  const latestOwner = useRef('');
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof f) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setServerErrors((e) => (e[k] ? { ...e, [k]: '' } : e));
  };
  const cap = dates.addDays(today, settings.max_days);
  const v = rules.validateNewTask(f, today, settings);
  const errOf = (k: string, show: boolean) => serverErrors[k] || (show ? v.errors.find((e) => e.field === k)?.msg ?? '' : '');
  const canRestricted = !!user && (user.manpower_access || user.role === 'admin');
  const ownerName = users.find((u) => u.id === f.owner)?.name ?? '';
  const id = (k: string) => `${reviewId ? 'rt' : 'f'}-${k}`;

  // Load warning (Rule 8.9): asked of the server as soon as the owner is picked, so it counts all
  // of the owner's open tasks (not only those this user can see). Stale answers are ignored.
  async function pickOwner(uid: string) {
    set('owner')(uid);
    setLoad(null);
    latestOwner.current = uid;
    if (!uid) return;
    try {
      const l = await fetchOwnerLoad(uid);
      if (latestOwner.current === uid) setLoad(l);
    } catch {
      if (latestOwner.current === uid) setLoad('error');
    }
  }
  const loadWarn = load && load !== 'error' && load.open > load.threshold;

  async function save() {
    setBanner('');
    setServerErrors({});
    setBusy(true);
    try {
      const res = await api.post<{ task: { code: string }; loadWarning?: { open: number; active: number } }>('/api/tt/tasks', {
        ...f, support, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), ...(reviewId ? { reviewId } : {}),
      });
      const lw = res.loadWarning;
      onCreated({ code: res.task.code, ownerName, warning: lw ? warnText(ownerName, lw.open, lw.active) : '' });
    } catch (e) {
      if (e instanceof ApiError) {
        setServerErrors(e.fields);
        if (!Object.keys(e.fields).length) setBanner(e.message);
      } else setBanner('Not saved – check connection and try again');
    } finally {
      setBusy(false);
    }
  }

  const text = (k: keyof typeof f, label: string, multi = false) => (
    <div className="field">
      <label htmlFor={id(k)}>{label}</label>
      {multi ? <textarea id={id(k)} rows={2} value={f[k]} onChange={(e) => set(k)(e.target.value)} /> : <input id={id(k)} value={f[k]} onChange={(e) => set(k)(e.target.value)} />}
      {errOf(k, false) && <p className="error small">{errOf(k, false)}</p>}
    </div>
  );
  const select = (k: keyof typeof f, label: string, options: [string, string][], onPick?: (v: string) => void) => (
    <div className="field">
      <label htmlFor={id(k)}>{label}</label>
      <select id={id(k)} value={f[k]} onChange={(e) => (onPick ?? set(k))(e.target.value)}>
        <option value="">Select…</option>
        {options.map(([oid, name]) => <option key={oid} value={oid}>{name}</option>)}
      </select>
      {errOf(k, false) && <p className="error small">{errOf(k, false)}</p>}
    </div>
  );

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (v.ok && !busy) void save(); }}>
      {banner && <p className="error banner" role="alert">{banner}</p>}
      {text('title', 'Title')}
      {select('category', 'Category', categories.filter((c) => !c.restricted || canRestricted).map((c) => [c.id, c.name]))}
      {select('area', 'Area / Equipment', areas.map((a) => [a.id, a.name]))}
      {select('owner', 'Owner', users.map((u) => [u.id, u.name]), pickOwner)}
      {f.owner && load === 'error' && <p className="error small" role="status">Could not check workload</p>}
      {f.owner && load && load !== 'error' && (
        <p className={loadWarn ? 'hint warn' : 'muted small'} role="status">
          {loadWarn ? warnText(ownerName, load.open, load.active) : `${ownerName} · ${load.open} open`}
          {loadWarn && <span className="small"> · {load.overdue} overdue</span>}
        </p>
      )}
      <div className="field">
        <label htmlFor={id('support')}>Support (optional)</label>
        <select id={id('support')} multiple value={support} onChange={(e) => setSupport(Array.from(e.target.selectedOptions, (o) => o.value))}>
          {users.filter((u) => u.id !== f.owner).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        {serverErrors.support && <p className="error small">{serverErrors.support}</p>}
      </div>
      {reviewId ? <p className="muted small">Source: Review meeting</p> : select('source', 'Source', SOURCES)}
      {select('priority', 'Priority', (['P1', 'P2', 'P3'] as const).map((p) => [p, `${p} · update every ${settings.windows[p]} days`]))}
      <WindowDatePicker
        label="Target date (agreed with owner)" value={f.target} onChange={set('target')} min={today} max={cap}
        hint={`Max ${settings.max_days} days: by ${dates.fmt(cap)}`} error={errOf('target', !!f.target)}
      />
      {text('doneMeans', 'Done means', true)}
      {text('tags', 'Tags (optional, comma separated)')}
      <div className="row">
        <button className="primary" type="submit" disabled={!v.ok || busy}>Assign task</button>
        {cancel}
      </div>
    </form>
  );
}

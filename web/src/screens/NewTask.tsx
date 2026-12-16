import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { WindowDatePicker } from '../components/WindowDatePicker';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fetchOptions, fetchOwnerLoad, fetchSettings, fetchUsers, type OwnerLoad } from '../lib/data';
import { dates } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { rules, todayNow } from '../lib/shared';

const SOURCES: [string, string][] = [
  ['review', 'Review meeting'], ['breakdown', 'Breakdown'], ['pm_finding', 'PM finding'],
  ['audit', 'Audit'], ['management', 'Management instruction'], ['self', 'Self'],
];

export function NewTask() {
  const { user } = useAuth();
  const nav = useNavigate();
  const today = todayNow();
  const { data, error } = useLoad(async () => {
    const [settings, categories, areas, users] = await Promise.all([fetchSettings(), fetchOptions('categories'), fetchOptions('areas'), fetchUsers()]);
    return { settings, categories, areas, users: users.filter((u) => u.active) };
  }, []);

  const [f, setF] = useState({ title: '', category: '', area: '', owner: '', source: '', priority: '', target: '', doneMeans: '', tags: '' });
  const [support, setSupport] = useState<string[]>([]);
  const [load, setLoad] = useState<OwnerLoad | 'error' | null>(null);
  const latestOwner = useRef('');
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { settings, categories, areas, users } = data;
  const set = (k: keyof typeof f) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setServerErrors((e) => (e[k] ? { ...e, [k]: '' } : e));
  };
  const cap = dates.addDays(today, settings.max_days);
  const v = rules.validateNewTask(f, today, settings);
  const errOf = (k: string, show: boolean) => serverErrors[k] || (show ? v.errors.find((e) => e.field === k)?.msg ?? '' : '');
  const canRestricted = !!user && (user.manpower_access || user.role === 'admin');
  const ownerName = users.find((u) => u.id === f.owner)?.name ?? '';

  // Load warning (Rule 8.9): asked of the server as soon as the owner is picked, so it counts all
  // of the owner's open tasks (not only those this user can see). Stale answers are ignored.
  async function pickOwner(id: string) {
    set('owner')(id);
    setLoad(null);
    latestOwner.current = id;
    if (!id) return;
    try {
      const l = await fetchOwnerLoad(id);
      if (latestOwner.current === id) setLoad(l);
    } catch {
      if (latestOwner.current === id) setLoad('error');
    }
  }
  const loadWarn = load && load !== 'error' && load.open > load.threshold;
  const warnText = (name: string, n: number, active: number) => `${name} has ${n} open tasks (${active} active). You can still assign.`;

  async function save() {
    setBanner('');
    setServerErrors({});
    setBusy(true);
    try {
      const res = await api.post<{ task: { code: string }; loadWarning?: { open: number; active: number } }>('/api/tt/tasks', {
        ...f, support, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      const lw = res.loadWarning;
      nav('/assigned', { state: { notice: `${res.task.code} created.${lw ? ' ' + warnText(ownerName, lw.open, lw.active) : ''}` } });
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
      <label htmlFor={`f-${k}`}>{label}</label>
      {multi ? <textarea id={`f-${k}`} rows={2} value={f[k]} onChange={(e) => set(k)(e.target.value)} /> : <input id={`f-${k}`} value={f[k]} onChange={(e) => set(k)(e.target.value)} />}
      {errOf(k, false) && <p className="error small">{errOf(k, false)}</p>}
    </div>
  );
  const select = (k: keyof typeof f, label: string, options: [string, string][], onPick?: (v: string) => void) => (
    <div className="field">
      <label htmlFor={`f-${k}`}>{label}</label>
      <select id={`f-${k}`} value={f[k]} onChange={(e) => (onPick ?? set(k))(e.target.value)}>
        <option value="">Select…</option>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      {errOf(k, false) && <p className="error small">{errOf(k, false)}</p>}
    </div>
  );

  return (
    <section>
      <h1>New task</h1>
      <p className="muted small">Assign to anyone, including yourself</p>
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
          <label htmlFor="f-support">Support (optional)</label>
          <select id="f-support" multiple value={support} onChange={(e) => setSupport(Array.from(e.target.selectedOptions, (o) => o.value))}>
            {users.filter((u) => u.id !== f.owner).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          {serverErrors.support && <p className="error small">{serverErrors.support}</p>}
        </div>
        {select('source', 'Source', SOURCES)}
        {select('priority', 'Priority', (['P1', 'P2', 'P3'] as const).map((p) => [p, `${p} · update every ${settings.windows[p]} days`]))}
        <WindowDatePicker
          label="Target date (agreed with owner)" value={f.target} onChange={set('target')} min={today} max={cap}
          hint={`Max ${settings.max_days} days: by ${dates.fmt(cap)}`} error={errOf('target', !!f.target)}
        />
        {text('doneMeans', 'Done means', true)}
        {text('tags', 'Tags (optional, comma separated)')}
        <div className="row">
          <button className="primary" type="submit" disabled={!v.ok || busy}>Assign task</button>
          <Link className="btn" to="/my">Cancel</Link>
        </div>
      </form>
      <aside className="panel">
        <h2>Before you assign</h2>
        <ul className="plain">
          <li>Agree the target date with the owner first</li>
          <li>One owner only; others as Support</li>
          <li>Max {settings.max_days} days; split bigger jobs</li>
          <li>Write what “done” looks like</li>
        </ul>
      </aside>
    </section>
  );
}

import { useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import {
  fetchCategories, fetchDepartments, fetchMailStatus, fetchPresets, fetchThresholds,
  type Category, type Dept, type MailStatus, type ThresholdSettings,
} from '../lib/adminData';
import { clearSettingsCache } from '../lib/data';
import { useAuth } from '../lib/auth';
import { useLoad } from '../lib/hooks';
import { pb } from '../lib/pb';
import { UsersTab } from './SettingsUsers';

const TABS = ['Users and roles', 'Departments', 'Categories and projects', 'Review presets', 'Thresholds', 'Email settings'] as const;
type Tab = (typeof TABS)[number];

export function Settings() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('Users and roles');
  const mail = useLoad(() => fetchMailStatus(), []);
  if (user && user.role !== 'admin') return <Navigate to="/my" replace />;

  const panel: Record<Tab, ReactNode> = {
    'Users and roles': <UsersTab smtp={!!mail.data?.enabled} />,
    Departments: <DepartmentsTab />,
    'Categories and projects': <CategoriesTab />,
    'Review presets': <PresetsTab />,
    Thresholds: <ThresholdsTab />,
    'Email settings': <EmailTab status={mail.data} failed={!!mail.error} />,
  };
  return (
    <section>
      <h1>Settings</h1>
      <div className="tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="settings-panel" onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <div id="settings-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>{panel[tab]}</div>
    </section>
  );
}

/** Runs a save, reporting success text or the server's message. */
function useSaver() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: okText });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError || e instanceof Error ? e.message : 'Not saved' });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const note = msg && (msg.ok ? <p className="hint" role="status">{msg.text}</p> : <p className="error banner" role="alert">{msg.text}</p>);
  return { run, busy, note };
}

function DepartmentsTab() {
  const { data, error, reload } = useLoad(fetchDepartments, []);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const s = useSaver();
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div>
      <p className="muted small">Shared visibility lets two departments that both have it on see each other's tasks (the Maintenance and Projects setup).</p>
      {s.note}
      <table className="ttable" aria-label="Departments">
        <thead><tr><th>Name</th><th>Shared visibility</th><th /></tr></thead>
        <tbody>{data.map((d) => <DeptRow key={d.id} d={d} busy={s.busy} save={(patch) => s.run(async () => { await pb.collection('departments').update(d.id, patch); reload(); }, `${patch.name ?? d.name} saved.`)} />)}</tbody>
      </table>
      <form className="panel" aria-label="Add department" onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void s.run(async () => { await pb.collection('departments').create({ name: name.trim(), shared_visibility: shared }); setName(''); setShared(false); reload(); }, `${name.trim()} added.`);
      }}>
        <h2>Add department</h2>
        <div className="field"><label htmlFor="nd-name">Department name</label><input id="nd-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <label className="radio"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Shared visibility</label>
        <div><button type="submit" className="primary" disabled={!name.trim() || s.busy}>Add department</button></div>
      </form>
    </div>
  );
}

function DeptRow({ d, busy, save }: { d: Dept; busy: boolean; save: (p: { name?: string; shared_visibility?: boolean }) => Promise<boolean> }) {
  const [name, setName] = useState(d.name);
  const [shared, setShared] = useState(d.shared_visibility);
  const dirty = name.trim() !== d.name || shared !== d.shared_visibility;
  return (
    <tr>
      <td><input type="text" aria-label={`Name of ${d.name}`} value={name} onChange={(e) => setName(e.target.value)} /></td>
      <td><input type="checkbox" aria-label={`Shared visibility for ${d.name}`} checked={shared} onChange={(e) => setShared(e.target.checked)} /></td>
      <td><button type="button" className="sm" aria-label={`Save ${d.name}`} disabled={!dirty || !name.trim() || busy} onClick={() => void save({ name: name.trim(), shared_visibility: shared })}>Save</button></td>
    </tr>
  );
}

function CategoriesTab() {
  const { data, error, reload } = useLoad(fetchCategories, []);
  const [name, setName] = useState('');
  const s = useSaver();
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const toggle = (c: Category, active: boolean) => s.run(async () => { await pb.collection('categories').update(c.id, { active }); reload(); }, `${c.name} is now ${active ? 'shown in' : 'hidden from'} New task.`);
  return (
    <div>
      <p className="muted small">Turning a category off hides it from New task only. Existing tasks keep showing it.</p>
      {s.note}
      <table className="ttable" aria-label="Categories">
        <thead><tr><th>Name</th><th>Kind</th><th>Restricted</th><th>Available in New task</th></tr></thead>
        <tbody>
          {data.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td><td>{c.kind === 'project' ? 'Project' : 'Type'}</td><td>{c.restricted ? 'Yes (Manpower)' : 'No'}</td>
              <td><label className="radio"><input type="checkbox" aria-label={`${c.name} available`} checked={c.active} disabled={s.busy} onChange={(e) => void toggle(c, e.target.checked)} /> {c.active ? 'Active' : 'Hidden'}</label></td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="panel" aria-label="Add project category" onSubmit={(e) => {
        e.preventDefault();
        const sort = data.length + 1;
        if (name.trim()) void s.run(async () => { await pb.collection('categories').create({ name: name.trim(), kind: 'project', restricted: false, active: true, sort }); setName(''); reload(); }, `${name.trim()} added.`);
      }}>
        <h2>Add project category</h2>
        <div className="field"><label htmlFor="nc-name">Project name</label><input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><button type="submit" className="primary" disabled={!name.trim() || s.busy}>Add category</button></div>
      </form>
    </div>
  );
}

function PresetsTab() {
  const { data, error, reload } = useLoad(fetchPresets, []);
  const s = useSaver();
  const [names, setNames] = useState<Record<string, string>>({});
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div>
      <p className="muted small">Presets are saved from the Review meeting screen. Here you can rename or remove them.</p>
      {s.note}
      {data.length === 0 && <p>No presets saved yet.</p>}
      <table className="ttable" aria-label="Review presets">
        <tbody>
          {data.map((p) => {
            const v = names[p.id] ?? p.name;
            return (
              <tr key={p.id}>
                <td><input type="text" aria-label={`Name of preset ${p.name}`} value={v} onChange={(e) => setNames({ ...names, [p.id]: e.target.value })} /></td>
                <td>
                  <div className="row">
                    <button type="button" className="sm" disabled={!v.trim() || v.trim() === p.name || s.busy} onClick={() => void s.run(async () => { await pb.collection('review_presets').update(p.id, { name: v.trim() }); reload(); }, 'Preset renamed.')}>Rename</button>
                    <button type="button" className="sm" disabled={s.busy} onClick={() => void s.run(async () => { await api.del(`/api/tt/review-presets/${p.id}`); reload(); }, `${p.name} removed.`)}>Delete</button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type Num = { label: string; get: (t: ThresholdSettings) => number; set: (t: ThresholdSettings, n: number) => ThresholdSettings; min?: number; max?: number };
const pri = (label: string, key: 'windows' | 'e1_days', p: 'P1' | 'P2' | 'P3'): Num => ({
  label: `${label} ${p}`, get: (t) => t[key][p], set: (t, n) => ({ ...t, [key]: { ...t[key], [p]: n } }),
});
const field = (label: string, key: 'escalate_multiplier' | 'max_days' | 'active_count' | 'load_warning' | 'commitment_target' | 'e4_days' | 'f2_days' | 'f3_days', max?: number): Num => ({
  label, get: (t) => t[key], set: (t, n) => ({ ...t, [key]: n }), max,
});
const NUMS: Num[] = [
  pri('Priority window (days)', 'windows', 'P1'), pri('Priority window (days)', 'windows', 'P2'), pri('Priority window (days)', 'windows', 'P3'),
  field('Escalation multiplier (× window)', 'escalate_multiplier'),
  field('Longest target (days after assignment)', 'max_days'),
  field('Active tasks per owner', 'active_count'),
  field('Load warning (open tasks above)', 'load_warning'),
  field('Commitment target (%)', 'commitment_target', 100),
  pri('Overdue days before escalation E1,', 'e1_days', 'P1'), pri('Overdue days before escalation E1,', 'e1_days', 'P2'), pri('Overdue days before escalation E1,', 'e1_days', 'P3'),
  field('Days before unassigned or stale alert E4', 'e4_days'),
  field('Done, not verified: remind after (days) F2', 'f2_days'),
  field('Waiting: remind after (days) F3', 'f3_days'),
];

function ThresholdsTab() {
  const { data, error } = useLoad(fetchThresholds, []);
  const [draft, setDraft] = useState<ThresholdSettings | null>(null);
  const s = useSaver();
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const t = draft ?? data;
  const valid = NUMS.every((n) => Number.isInteger(n.get(t)) && n.get(t) > 0 && n.get(t) <= (n.max ?? 365));
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (!valid || s.busy) return;
      const { id, ...rest } = t;
      void s.run(async () => { await pb.collection('settings').update(id, rest); clearSettingsCache(); }, 'Thresholds saved.');
    }}>
      <p className="muted small">Whole numbers only. The daily digest runs at 09:00 IST.</p>
      {s.note}
      <div className="grid2">
        {NUMS.map((n, i) => (
          <div className="field" key={i}>
            <label htmlFor={`th-${i}`}>{n.label}</label>
            <input id={`th-${i}`} type="number" min={1} max={n.max ?? 365} value={Number.isNaN(n.get(t)) ? '' : n.get(t)} onChange={(e) => setDraft(n.set(t, e.target.value === '' ? NaN : Number(e.target.value)))} />
          </div>
        ))}
      </div>
      <button type="submit" className="primary" disabled={!valid || s.busy}>Save thresholds</button>
    </form>
  );
}

function EmailTab({ status, failed }: { status: MailStatus | null; failed: boolean }) {
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    setRes(null);
    try {
      const r = await api.post<{ to: string }>('/api/tt/admin/test-mail');
      setRes({ ok: true, text: `Test email sent to ${r.to}.` });
    } catch (e) {
      setRes({ ok: false, text: e instanceof Error ? e.message : 'Could not send' });
    } finally {
      setBusy(false);
    }
  }
  if (failed) return <p className="error" role="alert">Could not load the email status.</p>;
  if (!status) return <p className="muted">Loading…</p>;
  return (
    <div>
      <dl className="details">
        <dt>Email sending</dt><dd>{status.enabled ? 'On' : 'Off'}</dd>
        <dt>SMTP server</dt><dd>{status.host || 'Not set'}</dd>
        <dt>Sender address</dt><dd>{status.senderAddress || 'Not set'}</dd>
      </dl>
      <p className="muted small">The SMTP server and its login are configured by IT in the PocketBase admin panel, not in this app.</p>
      {res && (res.ok ? <p className="hint" role="status">{res.text}</p> : <p className="error banner" role="alert">{res.text}</p>)}
      <button type="button" className="primary" disabled={busy || !status.enabled} onClick={() => void send()}>Send test email</button>
      {!status.enabled && <p className="muted small">Turn on SMTP first to send a test email.</p>}
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TempPasswords } from '../components/TempPasswords';
import { api, ApiError } from '../lib/api';
import { fetchAdminUsers, fetchDepartments, importUsers, type AdminUser, type Created } from '../lib/adminData';
import { useAuth } from '../lib/auth';
import { useLoad } from '../lib/hooks';

const ROLES: [string, string][] = [['user', 'User'], ['hod', 'HOD'], ['admin', 'Admin']];
const ROLE_LABEL: Record<string, string> = { user: 'User', hod: 'HOD', admin: 'Admin' };

interface Form {
  empCode: string;
  name: string;
  username: string;
  email: string;
  department: string;
  role: string;
  manpower: boolean;
  welcome: boolean;
}
const blank: Form = { empCode: '', name: '', username: '', email: '', department: '', role: 'user', manpower: false, welcome: false };

type Pending = { kind: 'reset' | 'deactivate'; user: AdminUser };

export function UsersTab({ smtp }: { smtp: boolean }) {
  const { user: me } = useAuth();
  const { data, error, reload } = useLoad(async () => {
    const [users, depts] = await Promise.all([fetchAdminUsers(), fetchDepartments()]);
    return { users, depts };
  }, []);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [passwords, setPasswords] = useState<Created[] | null>(null);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { users, depts } = data;
  const deptName = (id: string) => depts.find((d) => d.id === id)?.name ?? '';
  const shown = users.filter((u) => `${u.name} ${u.username} ${u.emp_code} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase()));

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Not saved – check connection and try again');
    } finally {
      setBusy(false);
    }
  }
  const unlock = (u: AdminUser) => act(async () => {
    await api.post(`/api/tt/users/${u.id}/unlock`);
    setNotice(`${u.name} is unlocked.`);
    reload();
  });
  const reactivate = (u: AdminUser) => act(async () => {
    await api.post(`/api/tt/users/${u.id}/reactivate`);
    setNotice(`${u.name} is active again. Tasks that were unassigned or moved when they left stay where they are.`);
    reload();
  });
  const confirmPending = () => pending && act(async () => {
    const { kind, user: u } = pending;
    setPending(null);
    if (kind === 'reset') {
      const r = await api.post<{ tempPassword: string }>(`/api/tt/users/${u.id}/reset-password`);
      setPasswords([{ id: u.id, username: u.username, tempPassword: r.tempPassword }]);
    } else {
      const r = await api.post<{ unassigned: number; reassignedAssigner: number }>(`/api/tt/users/${u.id}/deactivate`);
      setNotice(`${u.name} is deactivated. ${r.unassigned} open ${r.unassigned === 1 ? 'task is' : 'tasks are'} now Unassigned; ${r.reassignedAssigner} assigned by them moved to an admin.`);
    }
    reload();
  });

  return (
    <div>
      <div className="row">
        <button type="button" className="primary" onClick={() => { setAdding((a) => !a); setEditing(null); }}>Add user</button>
        <Link className="btn" to="/settings/import">Import users</Link>
        <input className="search" type="search" aria-label="Search users" placeholder="Search name, username, code" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {problem && <p className="error banner" role="alert">{problem}</p>}
      {notice && <p className="hint" role="status">{notice}</p>}
      {passwords && <TempPasswords items={passwords} onClose={() => setPasswords(null)} />}
      {adding && (
        <AddUser
          depts={depts} smtp={smtp}
          onCancel={() => setAdding(false)}
          onCreated={(c, welcomed) => { setAdding(false); setPasswords(welcomed ? null : [c]); setNotice(welcomed ? `${c.username} created. A welcome email is on its way.` : ''); reload(); }}
        />
      )}
      {editing && (
        <EditUser
          key={editing.id} user={editing} depts={depts} self={editing.id === me?.id}
          onCancel={() => setEditing(null)}
          onSaved={() => { setNotice(`${editing.name} updated.`); setEditing(null); reload(); }}
        />
      )}
      {pending && (
        <div className="panel" role="alertdialog" aria-label={pending.kind === 'reset' ? 'Confirm password reset' : 'Confirm deactivation'}>
          {pending.kind === 'reset' ? (
            <p>Reset the password for <strong>{pending.user.name}</strong>? They are signed out and must use a new temporary password.</p>
          ) : (
            <p>
              Deactivate <strong>{pending.user.name}</strong>? Their open tasks become Unassigned and tasks they assigned move to an admin.
              They can no longer sign in. Users are never deleted.
            </p>
          )}
          <div className="row">
            <button type="button" className="primary" disabled={busy} onClick={() => void confirmPending()}>
              {pending.kind === 'reset' ? 'Confirm reset' : 'Confirm deactivate'}
            </button>
            <button type="button" onClick={() => setPending(null)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="scrollx">
        <table className="ttable" aria-label="Users">
          <thead>
            <tr><th>Code</th><th>Name</th><th>Username</th><th>Email</th><th>Department</th><th>Role</th><th>Manpower</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id}>
                <td>{u.emp_code}</td><td>{u.name}</td><td>{u.username}</td><td>{u.email}</td><td>{deptName(u.department)}</td>
                <td>{ROLE_LABEL[u.role]}</td><td>{u.manpower_access ? 'Yes' : 'No'}</td>
                <td>
                  {!u.active ? <span className="badge state grey">Inactive</span> : u.locked ? <span className="badge state red">Locked</span>
                    : u.must_change_password ? <span className="badge state amber">Temp password</span> : <span className="badge state green">Active</span>}
                </td>
                <td>
                  <div className="row">
                    <button type="button" className="sm" aria-label={`Edit ${u.name}`} onClick={() => { setEditing(u); setAdding(false); }}>Edit</button>
                    <button type="button" className="sm" aria-label={`Reset password for ${u.name}`} onClick={() => setPending({ kind: 'reset', user: u })}>Reset password</button>
                    {u.locked && <button type="button" className="sm" aria-label={`Unlock ${u.name}`} disabled={busy} onClick={() => void unlock(u)}>Unlock</button>}
                    {!u.active && <button type="button" className="sm" aria-label={`Reactivate ${u.name}`} disabled={busy} onClick={() => void reactivate(u)}>Reactivate</button>}
                    {u.active && u.id !== me?.id && <button type="button" className="sm" aria-label={`Deactivate ${u.name}`} onClick={() => setPending({ kind: 'deactivate', user: u })}>Deactivate</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">{shown.length} of {users.length} users</p>
    </div>
  );
}

function AddUser({ depts, smtp, onCancel, onCreated }: {
  depts: { id: string; name: string }[]; smtp: boolean; onCancel: () => void; onCreated: (c: Created, welcomed: boolean) => void;
}) {
  const [f, setF] = useState<Form>(blank);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const complete = f.empCode.trim() && f.name.trim() && f.username.trim() && f.email.trim() && f.department;

  async function save() {
    setBusy(true);
    setErr('');
    try {
      const deptName = depts.find((d) => d.id === f.department)?.name ?? '';
      const welcomed = f.welcome && smtp;
      const res = await importUsers(
        [{ empCode: f.empCode, name: f.name, username: f.username, email: f.email, department: deptName, role: f.role, manpower: f.manpower ? 'Y' : 'N' }],
        'ready_only', welcomed,
      );
      if (res.created.length) onCreated(res.created[0], welcomed);
      else setErr(res.skipped[0] ? `Not created: ${res.skipped[0].msg}` : 'Not created');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Not created – check connection and try again');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" aria-label="Add user" onSubmit={(e) => { e.preventDefault(); if (complete && !busy) void save(); }}>
      <h2>Add user</h2>
      {err && <p className="error banner" role="alert">{err}</p>}
      <div className="grid2">
        <div className="field"><label htmlFor="au-code">Employee code</label><input id="au-code" value={f.empCode} onChange={(e) => set('empCode', e.target.value)} /></div>
        <div className="field"><label htmlFor="au-name">Full name</label><input id="au-name" value={f.name} onChange={(e) => set('name', e.target.value)} /></div>
        <div className="field"><label htmlFor="au-user">Username (e.g. a.ghosh)</label><input id="au-user" value={f.username} onChange={(e) => set('username', e.target.value)} /></div>
        <div className="field"><label htmlFor="au-email">Email</label><input id="au-email" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></div>
        <div className="field">
          <label htmlFor="au-dept">Department</label>
          <select id="au-dept" value={f.department} onChange={(e) => set('department', e.target.value)}>
            <option value="">Select…</option>
            {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="au-role">Role</label>
          <select id="au-role" value={f.role} onChange={(e) => set('role', e.target.value)}>
            {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>
      <label className="radio"><input type="checkbox" checked={f.manpower} onChange={(e) => set('manpower', e.target.checked)} /> Manpower access</label>
      <label className="radio"><input type="checkbox" checked={f.welcome && smtp} disabled={!smtp} onChange={(e) => set('welcome', e.target.checked)} /> Email a welcome message</label>
      {!smtp && <p className="muted small">Email is not set up, so the temporary password will be shown for you to hand over.</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={!complete || busy}>Create user</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function EditUser({ user, depts, self, onCancel, onSaved }: {
  user: AdminUser; depts: { id: string; name: string }[]; self: boolean; onCancel: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState({ name: user.name, email: user.email, department: user.department, role: user.role as string, manpower: user.manpower_access });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setErrs({});
    setBanner('');
    try {
      await api.post(`/api/tt/users/${user.id}/update`, {
        name: f.name, email: f.email, department: f.department, role: f.role, manpowerAccess: f.manpower,
      });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setErrs(e.fields);
      else setBanner(e instanceof Error ? e.message : 'Not saved');
    } finally {
      setBusy(false);
    }
  }
  const fe = (k: string) => errs[k] && <p className="error small">{errs[k]}</p>;

  return (
    <form className="panel" aria-label={`Edit ${user.name}`} onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
      <h2>Edit {user.name}</h2>
      <p className="muted small">Employee code {user.emp_code} and username {user.username} cannot be changed.</p>
      {banner && <p className="error banner" role="alert">{banner}</p>}
      <div className="grid2">
        <div className="field"><label htmlFor="eu-name">Full name</label><input id="eu-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />{fe('name')}</div>
        <div className="field"><label htmlFor="eu-email">Email</label><input id="eu-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />{fe('email')}</div>
        <div className="field">
          <label htmlFor="eu-dept">Department</label>
          <select id="eu-dept" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}>
            {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          {fe('department')}
        </div>
        <div className="field">
          <label htmlFor="eu-role">Role</label>
          <select id="eu-role" value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {self && <p className="muted small">You cannot change your own role.</p>}
          {fe('role')}
        </div>
      </div>
      <label className="radio"><input type="checkbox" checked={f.manpower} onChange={(e) => setF({ ...f, manpower: e.target.checked })} /> Manpower access</label>
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>Save changes</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { pb } from '../lib/pb';

export function Brand() {
  return (
    <div className="brandmark">
      <span className="co">CENTURY EXTRUSIONS LIMITED</span>
      <span className="app">Maintenance Task Tracker</span>
    </div>
  );
}

const STEPS = ['Set your password', 'Confirm your details', 'How it works'];

export function FirstSignIn({ step }: { step: 1 | 2 | 3 }) {
  return (
    <div className="auth-page">
      <div className="card wide">
        <Brand />
        <h1>Welcome to the Task Tracker</h1>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i + 1 === step ? 'now' : i + 1 < step ? 'done' : ''}>
              {i + 1 < step ? '✓' : i + 1} {s}
            </li>
          ))}
        </ol>
        <p className="muted small">First sign-in only. Takes about two minutes.</p>
        <p className="eyebrow">STEP {step} OF 3</p>
        {step === 1 && <SetPassword />}
        {step === 2 && <Details />}
        {step === 3 && <HowItWorks />}
      </div>
    </div>
  );
}

function SetPassword() {
  const { user, refresh, signInPassword } = useAuth();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const long = pw.length >= 8;
  const different = pw.length > 0 && pw !== signInPassword();
  const match = pw.length > 0 && pw === pw2;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { token } = await api.post<{ token: string }>('/api/tt/me/password', { newPassword: pw });
      pb.authStore.save(token, pb.authStore.record);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the password. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h2>Set your password</h2>
      <p>Hello {user?.name}. Your temporary password worked. Choose your own password to continue.</p>
      <label>
        New password
        <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
      </label>
      <label>
        Confirm new password
        <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
      </label>
      <ul className="checks">
        <li className={long ? 'ok' : ''}>{long ? '✓' : '○'} At least 8 characters</li>
        <li className={different ? 'ok' : ''}>{different ? '✓' : '○'} Different from the temporary password</li>
        <li className={match ? 'ok' : ''}>{match ? '✓' : '○'} Both entries match</li>
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy || !long || !different || !match}>Save password and continue</button>
    </form>
  );
}

function Details() {
  const { user, refresh } = useAuth();
  const [dept, setDept] = useState('');
  const [wrong, setWrong] = useState(false);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    pb.collection('departments')
      .getOne(user.department)
      .then((d) => setDept(d.name as string))
      .catch(() => setDept(''));
  }, [user]);

  async function confirm() {
    setError('');
    setBusy(true);
    try {
      await api.post('/api/tt/me/confirm-details', { ok: true });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function report() {
    setError('');
    setBusy(true);
    try {
      await api.post('/api/tt/me/confirm-details', { ok: false, note });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const role = user?.role === 'hod' ? 'HOD' : user?.role === 'admin' ? 'Admin' : 'User';
  return (
    <div>
      <h2>Confirm your details</h2>
      <p>Reminders and review summaries go to this email. Your department and role are set by the admin.</p>
      <dl className="details">
        <dt>Full name</dt><dd>{user?.name}</dd>
        <dt>Email</dt><dd>{user?.email}</dd>
        <dt>Department</dt><dd>{dept}</dd>
        <dt>Role</dt><dd>{role}</dd>
      </dl>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" onClick={confirm} disabled={busy}>Confirm and continue</button>
      {!wrong && (
        <button className="linkish" onClick={() => setWrong(true)}>Something here is wrong. Tell the admin.</button>
      )}
      {wrong && !sent && (
        <div className="report">
          <label>
            What is wrong?
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
          </label>
          <button onClick={report} disabled={busy}>Send to admin</button>
        </div>
      )}
      {sent && <p className="muted">The admin has been told. You can continue once they have corrected it, or confirm now.</p>}
    </div>
  );
}

function HowItWorks() {
  const { refresh } = useAuth();
  const nav = useNavigate();
  const [error, setError] = useState('');
  async function go() {
    try {
      await api.post('/api/tt/me/welcome-seen');
      await refresh();
      nav('/my', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not continue. Try again.');
    }
  }
  return (
    <div>
      <h2>How it works</h2>
      <ol className="rules">
        <li>
          <strong>Update before your next action date</strong>
          <p>You get one email at 9:00 am with anything due. If your next action date passes without an update, the task turns late.</p>
        </li>
        <li>
          <strong>Every update needs a next action and a date</strong>
          <p>Say what was done, what you will do next, and by when. “In progress” or “pending” are not accepted.</p>
        </li>
        <li>
          <strong>Priority decides how often you update</strong>
          <p>P1 every 2 days · P2 every 5 days · P3 every 9 days</p>
        </li>
      </ol>
      <p className="phone-only hint">
        Add this app to your home screen: tap ⋮ (Chrome) or Share › Add to Home Screen (iPhone).
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" onClick={go}>Go to My tasks</button>
    </div>
  );
}

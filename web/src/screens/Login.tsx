import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { Brand } from './FirstSignIn';

export function Login() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await signIn(username, password);
    } catch (err: any) {
      setError(err?.response?.message || 'Wrong username or password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="card" onSubmit={submit}>
        <Brand />
        <h1>Sign in</h1>
        <p className="muted">Tasks, follow-ups and reviews for Maintenance &amp; Projects, Kharagpur.</p>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>Sign in</button>
        <p className="muted small">Forgot password? Contact the admin.</p>
      </form>
    </div>
  );
}

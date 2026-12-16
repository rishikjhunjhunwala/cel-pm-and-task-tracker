import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { TempPasswords } from '../components/TempPasswords';
import { checkRows, fetchMailStatus, importUsers, type Created, type RowResult, type RowStatus } from '../lib/adminData';
import { downloadTemplate, FileProblem, parseUserFile, type ImportRow } from '../lib/userFile';

const LABEL: Record<RowStatus, string> = { ready: 'Ready', error: 'Error', duplicate: 'Duplicate', exists: 'Exists' };
const TONE: Record<RowStatus, string> = { ready: 'green', error: 'red', duplicate: 'amber', exists: 'grey' };

export function ImportUsers() {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [results, setResults] = useState<RowResult[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'ready_only' | 'all_or_nothing'>('ready_only');
  const [welcome, setWelcome] = useState(false);
  const [smtp, setSmtp] = useState(false);
  const [done, setDone] = useState<{ created: Created[]; skipped: RowResult[]; aborted: boolean; welcomed: boolean } | null>(null);
  const [passwords, setPasswords] = useState<Created[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchMailStatus().then((m) => setSmtp(m.enabled), () => setSmtp(false));
  }, []);

  async function pick(file: File | undefined) {
    setProblem('');
    setDone(null);
    setRows([]);
    setResults([]);
    if (!file) return;
    setBusy(true);
    try {
      const parsed = await parseUserFile(file);
      setRows(parsed);
      setResults(await checkRows(parsed));
    } catch (e) {
      setProblem(e instanceof FileProblem ? e.message : 'Could not check the file. Check connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const count = (s: RowStatus) => results.filter((r) => r.status === s).length;
  const ready = count('ready');
  const blocking = count('error') + count('duplicate');
  const held = mode === 'all_or_nothing' && blocking > 0;

  async function run() {
    setBusy(true);
    setProblem('');
    try {
      const res = await importUsers(rows, mode, welcome && smtp);
      const welcomed = welcome && smtp;
      setDone({ created: res.created, skipped: res.skipped, aborted: !!res.aborted, welcomed });
      setPasswords(res.created.length && !welcomed ? res.created : null);
      if (res.created.length) {
        setRows([]);
        setResults([]);
        if (fileInput.current) fileInput.current.value = '';
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Not imported – check connection and try again');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <p className="small"><Link to="/settings">‹ Settings</Link></p>
      <h1>Import users</h1>
      <p className="muted small">
        Every row is checked before anything is saved. Existing employee codes are skipped, never overwritten; edit existing users one by one in Settings.
      </p>

      <div className="panel">
        <div className="row">
          <button type="button" onClick={() => void downloadTemplate()}>Download template</button>
        </div>
        <div className="field">
          <label htmlFor="import-file">Upload filled template (.xlsx or .csv, up to 500 rows, 1 MB)</label>
          <input id="import-file" ref={fileInput} type="file" accept=".xlsx,.csv" onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
        {problem && <p className="error banner" role="alert">{problem}</p>}
      </div>

      {results.length > 0 && (
        <div className="panel">
          <p role="status" className="import-summary">
            <strong>{ready} ready</strong> · {count('error')} with errors · {count('duplicate')} duplicate · {count('exists')} already exist
          </p>
          <div className="scrollx">
            <table className="ttable">
              <thead>
                <tr><th>Row</th><th>Employee code</th><th>Name</th><th>Username</th><th>Department</th><th>Role</th><th>Status</th><th>Detail</th></tr>
              </thead>
              <tbody>
                {results.map((r) => {
                  const x = rows[r.row - 2];
                  return (
                    <tr key={r.row}>
                      <td>{r.row}</td><td>{x.empCode}</td><td>{x.name}</td><td>{x.username}</td><td>{x.department}</td><td>{x.role}</td>
                      <td><span className={`badge state ${TONE[r.status]}`}>{LABEL[r.status]}</span></td>
                      <td>{r.msg}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <fieldset className="field">
            <legend>When some rows are not ready</legend>
            <label className="radio"><input type="radio" name="mode" checked={mode === 'ready_only'} onChange={() => setMode('ready_only')} /> Import the ready rows now</label>
            <label className="radio"><input type="radio" name="mode" checked={mode === 'all_or_nothing'} onChange={() => setMode('all_or_nothing')} /> Import nothing until every row is ready</label>
          </fieldset>
          <label className="radio">
            <input type="checkbox" checked={welcome && smtp} disabled={!smtp} onChange={(e) => setWelcome(e.target.checked)} /> Email a welcome message
          </label>
          {!smtp && <p className="muted small">Email is not set up, so temporary passwords will be shown here for you to hand over.</p>}
          {held && <p className="hint warn" role="status">Nothing will be imported until the {blocking} row(s) marked Error or Duplicate are fixed in the file and uploaded again.</p>}
          <div>
            <button type="button" className="primary" disabled={busy || ready === 0 || held} onClick={() => void run()}>
              Import {ready} {ready === 1 ? 'user' : 'users'}
            </button>
          </div>
        </div>
      )}

      {done && (
        <div className="panel" role="status">
          {done.aborted ? (
            <p><strong>Nothing was imported</strong> because some rows have errors or duplicates.</p>
          ) : (
            <p>
              <strong>{done.created.length} {done.created.length === 1 ? 'user' : 'users'} created.</strong>{' '}
              {done.welcomed && done.created.length > 0 && 'Welcome emails are being sent. '}
              {done.skipped.length > 0 && `${done.skipped.length} row(s) skipped.`}
            </p>
          )}
          <p><Link to="/settings">Back to Users and roles</Link></p>
        </div>
      )}
      {passwords && <TempPasswords items={passwords} onClose={() => setPasswords(null)} />}
    </section>
  );
}

import { Link, useNavigate } from 'react-router-dom';
import { NewTaskForm } from '../components/NewTaskForm';
import { fetchOptions, fetchSettings, fetchUsers } from '../lib/data';
import { useLoad } from '../lib/hooks';

export function NewTask() {
  const nav = useNavigate();
  const { data, error } = useLoad(async () => {
    const [settings, categories, areas, users] = await Promise.all([fetchSettings(), fetchOptions('categories'), fetchOptions('areas'), fetchUsers()]);
    return { settings, categories, areas, users: users.filter((u) => u.active) };
  }, []);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { settings } = data;

  return (
    <section>
      <h1>New task</h1>
      <p className="muted small">Assign to anyone, including yourself</p>
      <NewTaskForm
        {...data}
        onCreated={(c) => nav('/assigned', { state: { notice: `${c.code} created.${c.warning ? ' ' + c.warning : ''}` } })}
        cancel={<Link className="btn" to="/my">Cancel</Link>}
      />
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

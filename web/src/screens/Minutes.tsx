import { Link, useLocation, useParams } from 'react-router-dom';
import { fetchOptions, fetchUsers } from '../lib/data';
import { dates } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { pb } from '../lib/pb';
import { eventDate, eventRows, fetchClosedReviews, fetchReview, normalizeFilters, type Minutes as MinutesData } from '../lib/reviews';
import { todayNow } from '../lib/shared';

/** Last 3 months of closed reviews. */
export function MinutesList() {
  const today = todayNow();
  const { data, error } = useLoad(() => fetchClosedReviews(dates.addDays(today, -92)), [today]);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <section>
      <h1>Meeting minutes</h1>
      <p className="muted small">Reviews closed in the last 3 months</p>
      {data.length === 0 && <p className="muted">No reviews closed yet.</p>}
      {data.length > 0 && (
        <table className="ttable">
          <thead>
            <tr><th>Date</th><th>Chair</th><th>Present</th><th>Tasks discussed</th><th>Next actions agreed</th><th>Target changes</th><th /></tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.id}>
                <td>{dates.fmt(r.closed)}</td>
                <td>{r.summary?.chair.name}</td>
                <td>{r.summary?.present.length}</td>
                <td>{r.summary?.counts.tasks}</td>
                <td>{r.summary?.counts.nextActions}</td>
                <td>{r.summary?.counts.targetChanges}</td>
                <td><Link className="btn sm" to={`/minutes/${r.id}`}>Open</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

async function exportExcel(m: MinutesData) {
  const XLSX = await import('xlsx');
  const changes = m.events.flatMap((ev) =>
    eventRows(ev).map((r) => ({
      Date: dates.fmt(eventDate(ev)), Task: ev.code, Title: ev.title, Owner: ev.ownerName, Change: r.change, Detail: r.detail, 'Recorded by': ev.actorName,
    })),
  );
  const attendance = [
    ...m.present.map((p) => ({ Name: p.name, Department: p.department, Attendance: 'Present' })),
    ...m.absent.map((p) => ({ Name: p.name, Department: p.department, Attendance: 'Absent' })),
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(changes), 'Changes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(attendance), 'Attendance');
  XLSX.writeFile(wb, `review-minutes-${m.date}.xlsx`);
}

export function MinutesDetail() {
  const id = useParams().id!;
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const { data, error } = useLoad(async () => {
    const [review, users, cats, depts] = await Promise.all([
      fetchReview(id), fetchUsers(), fetchOptions('categories'), pb.collection('departments').getFullList(),
    ]);
    return { review, users, cats, depts: depts as any[] };
  }, [id]);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const m = data.review.summary;
  if (!m) return <p className="muted">These minutes are not available (the review is still open).</p>;
  const f = normalizeFilters(m.filters);
  const name = (list: { id: string; name: string }[], x: string) => list.find((y) => y.id === x)?.name ?? '';
  const filterText = [
    f.departments.length ? `Departments: ${f.departments.map((d) => name(data.depts, d)).join(', ')}` : 'All departments',
    f.category && `Category: ${name(data.cats, f.category)}`,
    f.priority && `Priority: ${f.priority}`,
    f.assigner && `Assigner: ${name(data.users, f.assigner)}`,
    f.includeWaiting && 'Waiting included',
    f.includeDone && 'Done included',
    m.presetName && `Preset: ${m.presetName}`,
  ].filter(Boolean).join(' · ');

  return (
    <section className="minutes">
      <p className="small no-print"><Link to="/minutes">← All minutes</Link></p>
      {notice && <p className="hint no-print" role="status">{notice}</p>}
      <div className="head">
        <div>
          <h1>Review minutes · {dates.fmt(m.date)}</h1>
          <p className="muted small">Chair {m.chair.name}</p>
        </div>
        <div className="row no-print">
          <button onClick={() => void exportExcel(m)}>Export Excel</button>
          <button onClick={() => window.print()}>Print / PDF</button>
        </div>
      </div>
      <p className="small">{filterText}</p>
      <p>
        <strong>{m.counts.tasks}</strong> tasks discussed ·{' '}
        {!!m.counts.newTasks && <><strong>{m.counts.newTasks}</strong> new {m.counts.newTasks === 1 ? 'task' : 'tasks'} ·{' '}</>}
        <strong>{m.counts.nextActions}</strong> next {m.counts.nextActions === 1 ? 'action' : 'actions'} agreed ·{' '}
        <strong>{m.counts.targetChanges}</strong> target {m.counts.targetChanges === 1 ? 'change' : 'changes'} · <strong>{m.counts.remarks}</strong> {m.counts.remarks === 1 ? 'remark' : 'remarks'}
      </p>

      <h2>Attendance</h2>
      <table className="ttable">
        <thead><tr><th>Name</th><th>Department</th><th>Attendance</th></tr></thead>
        <tbody>
          {m.present.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.department}</td><td>Present</td></tr>)}
          {m.absent.map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.department}</td><td>Absent</td></tr>)}
        </tbody>
      </table>

      <h2>Changes</h2>
      {m.events.length === 0 ? <p className="muted">No changes were recorded.</p> : (
        <table className="ttable">
          <thead><tr><th>Task</th><th>Owner</th><th>Change</th><th>Detail</th><th>By</th></tr></thead>
          <tbody>
            {m.events.flatMap((ev) => eventRows(ev).map((r, i) => (
              <tr key={`${ev.id}-${i}`}>
                <td>{ev.code} · {ev.title}</td>
                <td>{ev.ownerName}{m.absent.some((a) => a.id === ev.ownerId) && <span className="tag amber">Absent</span>}</td>
                <td>{r.change}</td>
                <td>{r.detail}</td>
                <td>{ev.actorName}</td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
    </section>
  );
}

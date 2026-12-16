import type { ChartConfiguration } from 'chart.js';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChartCanvas } from '../components/ChartCanvas';
import { PriorityBadge } from '../components/StateBadge';
import { useAuth } from '../lib/auth';
import { fetchDashboard, type DashboardData } from '../lib/dashboard';
import { fetchSettings, fetchTasks, type NextActionRow, type Task } from '../lib/data';
import { dates } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { pb } from '../lib/pb';
import { metrics, sortForReview, weekStart } from '../lib/shared';

const GREEN = '#0A5F02';
const GREEN_LIGHT = '#8fbf86';
const RED = '#b3261e';
// Overdue buckets: light to dark so the order reads even without colour; always labelled in the legend.
const BUCKET_STYLE: [string, string, string][] = [
  ['on_time', 'On time', '#5a9e50'],
  ['1-7', '1–7 days', '#f0c24b'],
  ['8-15', '8–15 days', '#e0862a'],
  ['16-30', '16–30 days', '#c2412d'],
  ['>30', 'Over 30 days', '#6e1414'],
];

const pctText = (v: number | null) => (v === null ? '—' : `${v}%`);

function delta(now: number | null, prev: number | null, unit = ''): string {
  if (now === null || prev === null) return '— vs last week';
  const d = now - prev;
  if (d === 0) return `no change vs last week`;
  return `${d > 0 ? '▲' : '▼'} ${dates.signedDays(d)}${unit} vs last week`;
}

function Tile({ label, value, sub, change, tone }: { label: string; value: string; sub?: string; change: string; tone?: 'bad' | 'good' }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="muted small">{sub}</div>}
      <div className={`small tile-change ${tone ?? ''}`}>{change}</div>
    </div>
  );
}

function Panel({ id, title, wide, children }: { id: string; title: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`panel${wide ? ' wide' : ''}`} aria-labelledby={id} data-panel={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

const horizontal = (data: DashboardData): ChartConfiguration => ({
  type: 'bar',
  data: {
    labels: data.loadByPerson.map((p) => `${p.name} (${p.total})`),
    datasets: BUCKET_STYLE.map(([key, label, colour]) => ({ label, backgroundColor: colour, data: data.loadByPerson.map((p) => p.buckets[key] ?? 0) })),
  },
  options: {
    indexAxis: 'y',
    scales: { x: { stacked: true, title: { display: true, text: 'Open tasks' }, ticks: { precision: 0 } }, y: { stacked: true } },
    plugins: { legend: { position: 'bottom' } },
  },
});

const keptChart = (data: DashboardData): ChartConfiguration => ({
  type: 'bar',
  data: {
    labels: data.keptByPerson.map((p) => p.name),
    datasets: [
      { type: 'bar', label: 'This week', backgroundColor: GREEN, data: data.keptByPerson.map((p) => p.week.pct) },
      { type: 'bar', label: '4 weeks', backgroundColor: GREEN_LIGHT, data: data.keptByPerson.map((p) => p.fourWeek.pct) },
      {
        type: 'line', label: `Target ${data.target}%`, borderColor: RED, borderDash: [6, 4], pointRadius: 0, borderWidth: 2,
        data: data.keptByPerson.map(() => data.target),
      },
    ],
  } as ChartConfiguration['data'],
  options: { scales: { y: { min: 0, max: 100, title: { display: true, text: 'Commitment kept %' } } }, plugins: { legend: { position: 'bottom' } } },
});

const weekLabels = (rows: { start: string }[]) => rows.map((r) => dates.fmtShort(r.start));

const openedClosed = (data: DashboardData): ChartConfiguration => ({
  type: 'bar',
  data: {
    labels: weekLabels(data.openedClosed12w),
    datasets: [
      { label: 'Opened', backgroundColor: GREEN, data: data.openedClosed12w.map((r) => r.opened) },
      { label: 'Closed', backgroundColor: '#7a8a78', data: data.openedClosed12w.map((r) => r.closed) },
    ],
  },
  options: { scales: { x: { title: { display: true, text: 'Week starting (Monday)' } }, y: { ticks: { precision: 0 }, title: { display: true, text: 'Tasks' } } }, plugins: { legend: { position: 'bottom' } } },
});

const overdueLine = (data: DashboardData): ChartConfiguration => ({
  type: 'line',
  data: {
    labels: weekLabels(data.overduePct12w),
    datasets: [{ label: 'Overdue %', borderColor: RED, backgroundColor: RED, data: data.overduePct12w.map((r) => r.pct), spanGaps: false, tension: 0 }],
  },
  options: { scales: { x: { title: { display: true, text: 'Week starting (Monday)' } }, y: { min: 0, max: 100, title: { display: true, text: 'Overdue % of open' } } }, plugins: { legend: { position: 'bottom' } } },
});

const categoryChart = (data: DashboardData): ChartConfiguration => ({
  type: 'bar',
  data: {
    labels: data.byCategory.map((c) => c.category),
    datasets: [
      { label: 'Open', backgroundColor: GREEN, data: data.byCategory.map((c) => c.open) },
      { label: 'Overdue', backgroundColor: RED, data: data.byCategory.map((c) => c.overdue) },
    ],
  },
  options: { indexAxis: 'y', scales: { x: { ticks: { precision: 0 }, title: { display: true, text: 'Tasks' } } }, plugins: { legend: { position: 'bottom' } } },
});

const waitingChart = (data: DashboardData): ChartConfiguration => ({
  type: 'bar',
  data: { labels: data.waitingOn.map((w) => w.label), datasets: [{ label: 'Waiting tasks', backgroundColor: '#8a5a00', data: data.waitingOn.map((w) => w.count) }] },
  options: { indexAxis: 'y', scales: { x: { ticks: { precision: 0 }, title: { display: true, text: 'Tasks waiting' } } }, plugins: { legend: { position: 'bottom' } } },
});

interface PersonData {
  tasks: Task[];
  nas: Record<string, NextActionRow[]>;
}

async function loadPerson(owner: string): Promise<PersonData> {
  const tasks = await fetchTasks(pb.filter('owner = {:o} && (status = "open" || status = "in_progress" || status = "waiting")', { o: owner }));
  const rows = await pb.collection('next_actions').getFullList({ filter: pb.filter('owner = {:o}', { o: owner }), sort: '-due' });
  const nas: Record<string, NextActionRow[]> = {};
  for (const n of rows as any[]) {
    (nas[n.task] ??= []).push({ id: n.id, text: n.text, due: String(n.due).slice(0, 10), source: n.source, outcome: n.outcome, created: n.created, owner: n.owner });
  }
  return { tasks, nas };
}

/** A person's open tasks in review order, with the last committed action beside the current next action. */
function PersonList({ owner, name, today, onClose }: { owner: string; name: string; today: string; onClose: () => void }) {
  const state = useLoad(async () => ({ person: await loadPerson(owner), settings: await fetchSettings() }), [owner]);
  const rows = useMemo(() => {
    if (!state.data) return [];
    return sortForReview(state.data.person.tasks, today, state.data.settings);
  }, [state.data, today]);
  return (
    <section className="panel wide" aria-label={`Ranked list for ${name}`} data-panel="person">
      <h2>{name}: open tasks in review order</h2>
      <button onClick={onClose}>Close list</button>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      {state.data && (
        <table className="rv">
          <thead>
            <tr><th>Rank</th><th>ID · Title</th><th>Overdue / due in</th><th>Last committed action</th><th>Current next action</th></tr>
          </thead>
          <tbody>
            {rows.map((t, i) => {
              const nas = state.data!.person.nas[t.id] ?? [];
              const last = nas.find((n) => n.outcome === 'kept' || n.outcome === 'not_kept');
              const over = metrics.daysOverdue(t, today);
              const left = dates.diffDays(t.current_target, today);
              return (
                <tr key={t.id}>
                  <td>{i + 1}</td>
                  <td><Link to={`/t/${t.code}`}><strong>{t.title}</strong></Link><div className="muted small">{t.code} <PriorityBadge priority={t.priority} /></div></td>
                  <td>{over > 0 ? <span className="tag red">{dates.signedDays(over)} overdue</span> : left === 0 ? 'Due today' : `${dates.signedDays(-left)} days`}</td>
                  <td>
                    {last ? (
                      <>{last.text}<div className="muted small">by {dates.fmtShort(last.due)}</div>
                        {last.outcome === 'kept' ? <span className="tag green">✓ Kept</span> : <span className="tag red">✕ Not kept</span>}</>
                    ) : <span className="muted">–</span>}
                  </td>
                  <td>
                    {t.next_action ? <>{t.next_action}<div className="muted small">by {dates.fmtShort(t.next_action_date)}</div></> : <span className="muted">–</span>}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={5} className="muted">No open tasks.</td></tr>}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function Dashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const isHod = user?.role === 'hod';
  const selected = isHod ? [user!.department] : (params.get('departments') ?? '').split(',').filter(Boolean);
  const key = selected.join(',');
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);

  const depts = useLoad(async () => (await pb.collection('departments').getFullList({ sort: 'name' })).map((d: any) => ({ id: d.id as string, name: d.name as string })), []);
  const dash = useLoad(() => fetchDashboard(selected), [key]);
  const data = dash.data;

  const toggle = (id: string) => {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    setParams(next.length ? { departments: next.join(',') } : {}, { replace: true });
  };
  const h = data?.headline;
  const charts = useMemo(
    () => (data ? { load: horizontal(data), kept: keptChart(data), oc: openedClosed(data), od: overdueLine(data), cat: categoryChart(data), wait: waitingChart(data) } : null),
    [data],
  );

  return (
    <section className="dashboard">
      <div className="dash-head">
        <h1>Team dashboard</h1>
        <button className="primary" onClick={() => nav(`/review${key ? `?departments=${key}` : ''}`)}>Start review</button>
      </div>
      {!isHod && (
        <fieldset className="dept-pick">
          <legend className="small muted">Departments ({selected.length ? `${selected.length} selected` : 'all'})</legend>
          {(depts.data ?? []).map((d) => (
            <label key={d.id} className="inline">
              <input type="checkbox" checked={selected.includes(d.id)} onChange={() => toggle(d.id)} /> {d.name}
            </label>
          ))}
        </fieldset>
      )}
      {dash.error && <p className="error" role="alert">{dash.error}</p>}
      {!data && !dash.error && <p className="muted">Loading…</p>}
      {data && h && charts && (
        <>
          <p className="muted small">Week of {dates.fmt(weekStart(data.today))} (Monday to Sunday); change is against last week.</p>
          <Panel id="p-headline" title="Headline" wide>
            <div className="tiles">
              <Tile label="Open tasks" value={String(h.open.value)} change={delta(h.open.value, h.open.prev)} />
              <Tile
                label="Overdue" value={`${h.overdue.count} (${pctText(h.overdue.pct)})`} sub="of open, from original target"
                change={delta(h.overdue.pct, h.overdue.prevPct, ' pts')} tone={h.overdue.pct !== null && h.overdue.prevPct !== null && h.overdue.pct > h.overdue.prevPct ? 'bad' : undefined}
              />
              <Tile
                label="Commitment kept (4 weeks)" value={pctText(h.kept.pct)} sub={`${h.kept.kept} of ${h.kept.due} actions · target ${data.target}%`}
                change={delta(h.kept.pct, h.kept.prevPct, ' pts')}
              />
              <Tile label="Opened this week" value={String(h.opened.value)} change={delta(h.opened.value, h.opened.prev)} />
              <Tile label="Closed this week" value={String(h.closed.value)} change={delta(h.closed.value, h.closed.prev)} />
            </div>
          </Panel>

          <div className="panels">
            <Panel id="p-load" title="Load and lateness by person">
              {data.loadByPerson.length ? (
                <>
                  <ChartCanvas config={charts.load} label="Open tasks per person, stacked by days overdue" height={Math.max(200, 44 * data.loadByPerson.length + 90)} />
                  <p className="small muted">Open a person's ranked list:</p>
                  <div className="chips">
                    {data.loadByPerson.map((p) => (
                      <button key={p.owner} className="chip" onClick={() => setPerson({ id: p.owner, name: p.name })}>{p.name}</button>
                    ))}
                  </div>
                </>
              ) : <p className="muted">No open tasks.</p>}
            </Panel>
            <Panel id="p-kept" title="Commitment kept by person">
              {data.keptByPerson.length ? <ChartCanvas config={charts.kept} label="Commitment kept percentage per person, this week and four weeks, against target" /> : <p className="muted">No commitments due yet.</p>}
            </Panel>
            <Panel id="p-oc" title="Opened vs closed, last 12 weeks">
              <ChartCanvas config={charts.oc} label="Tasks opened and closed per week, last 12 weeks" />
            </Panel>
            <Panel id="p-od" title="Team overdue %, last 12 weeks">
              <ChartCanvas config={charts.od} label="Team overdue percentage per week, last 12 weeks" />
              <p className="small muted">A gap means no snapshot was stored for that week.</p>
            </Panel>
            <Panel id="p-cat" title="Open and overdue by category">
              {data.byCategory.length ? <ChartCanvas config={charts.cat} label="Open and overdue tasks per category" height={Math.max(200, 44 * data.byCategory.length + 80)} /> : <p className="muted">No open tasks.</p>}
            </Panel>
            <Panel id="p-wait" title="Waiting on whom">
              {data.waitingOn.length ? <ChartCanvas config={charts.wait} label="Waiting tasks per department or vendor" height={Math.max(180, 44 * data.waitingOn.length + 80)} /> : <p className="muted">Nothing is waiting.</p>}
            </Panel>
          </div>

          {person && <PersonList owner={person.id} name={person.name} today={data.today} onClose={() => setPerson(null)} />}

          <Panel id="p-oldest" title="10 oldest overdue tasks" wide>
            {data.oldestOverdue.length ? (
              <table className="rv">
                <thead><tr><th>ID · Title</th><th>Owner</th><th>Priority</th><th>Overdue</th></tr></thead>
                <tbody>
                  {data.oldestOverdue.map((t) => (
                    <tr key={t.id}>
                      <td><Link to={`/t/${t.code}`}><strong>{t.title}</strong></Link><div className="muted small">{t.code}</div></td>
                      <td>{t.ownerName}</td>
                      <td><PriorityBadge priority={t.priority} /></td>
                      <td><span className="tag red">{dates.signedDays(t.days)} days overdue</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="muted">Nothing is overdue.</p>}
          </Panel>
        </>
      )}
    </section>
  );
}

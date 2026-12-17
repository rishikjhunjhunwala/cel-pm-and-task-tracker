import { dates } from '../lib/format';
import { istDate, type NextActionRow, type Task, type TaskEvent } from '../lib/data';

const SOURCE_LABEL = { owner: 'OWNER', assigner: 'ASSIGNER', review: 'REVIEW', system: 'SYSTEM' } as const;

interface Item {
  key: string;
  at: string;
  source: keyof typeof SOURCE_LABEL;
  who: string;
  kind: string;
  lines: string[];
}

function describe(e: TaskEvent, task: Task, name: (id: string) => string): { kind: string; lines: string[] } {
  const d = e.data;
  const nd = (x: string) => dates.fmtShort(x);
  switch (e.type) {
    case 'created':
      return { kind: 'created', lines: [`${task.categoryName} · Source: ${task.source.replace('_', ' ')} · Target ${nd(d.target)}`] };
    case 'update':
      return {
        kind: 'update',
        lines: [d.latestUpdate, `Next: ${d.nextAction} · by ${nd(d.nextActionDate)}${d.status === 'waiting' ? ` · waiting on ${d.waitingOn}` : ''}${d.status === 'done' ? ' · marked done' : ''}`],
      };
    case 'commitment':
      return { kind: 'commitment', lines: [`${d.outcome === 'kept' ? '✓ Kept' : '✕ Not kept'}: ${d.text} (${nd(d.due)})`] };
    case 'target_change': {
      const push = d.pushDays > 0 ? `pushed ${dates.signedDays(d.pushDays)} days` : `pulled in ${dates.signedDays(d.pushDays)} days`;
      return { kind: `target change ${d.changeNo}`, lines: [`Target ${push} (change ${d.changeNo}): ${nd(d.old)} → ${nd(d.new)} · ${d.remark}`] };
    }
    case 'status':
      return { kind: 'status', lines: [`${d.from} → ${d.to}${d.reason ? ` · ${d.reason}` : d.remark ? ` · ${d.remark}` : ''}`] };
    case 'reassign':
      return { kind: 'new owner', lines: [`${name(d.from) || 'Unassigned'} → ${name(d.to)} · ${d.reason}`] };
    case 'review_remark':
    case 'assigner_remark':
      return { kind: 'remark', lines: [d.remark] };
    case 'review_entry': // the agreed next action itself is listed from next_actions
      return {
        kind: 'review change',
        lines: [
          d.priority && `Priority ${d.priority.from} → ${d.priority.to}`,
          d.rankOverride && `Rank override ${d.rankOverride.from || 'none'} → ${d.rankOverride.to || 'none'}`,
        ].filter(Boolean) as string[],
      };
    case 'edit': {
      const LABEL: Record<string, string> = { title: 'Title', doneMeans: 'Done means', priority: 'Priority', support: 'Support', tags: 'Tags' };
      const show = (k: string, v: unknown) => {
        if (!Array.isArray(v)) return String(v ?? '');
        const list = k === 'support' ? v.map((id) => name(id) || id) : v;
        return list.length ? list.join(', ') : '—';
      };
      return {
        kind: 'edited',
        lines: Object.entries((d.changes ?? {}) as Record<string, { from: unknown; to: unknown }>)
          .map(([k, c]) => `${LABEL[k] ?? k}: ${show(k, c.from)} → ${show(k, c.to)}`),
      };
    }
    case 'reminder_sent':
      return { kind: 'reminder', lines: [`Reminder sent to ${name(d.to)}`] };
    default:
      return { kind: e.type, lines: [] };
  }
}

/** Timeline, newest first, with Owner / Assigner / Review tags. */
export function History({ task, events, nextActions, names }: { task: Task; events: TaskEvent[]; nextActions: NextActionRow[]; names: Record<string, string> }) {
  const name = (id: string) => names[id] ?? '';
  const items: Item[] = events
    .map((e) => ({ key: e.id, at: e.created, source: e.source, who: name(e.actor), ...describe(e, task, name) }))
    .filter((i) => i.kind !== 'review change' || i.lines.length > 0);
  // Next actions agreed in review have no event of their own; owner ones appear in the update.
  for (const n of nextActions.filter((n) => n.source === 'review')) {
    items.push({ key: n.id, at: n.created, source: 'review', who: '', kind: 'next action', lines: [`${n.text} · by ${dates.fmtShort(n.due)}`] });
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return (
    <ol className="timeline">
      {items.map((i) => (
        <li key={i.key} className={`ev ${i.source}`}>
          <p className="eyebrow">
            <span className={`tag ${i.source}`}>{SOURCE_LABEL[i.source]}</span> {dates.fmtShort(istDate(i.at)).toUpperCase()} · {i.kind}
            {i.who ? ` · ${i.who}` : ''}
          </p>
          {i.lines.map((l, k) => <p key={k}>{l}</p>)}
        </li>
      ))}
    </ol>
  );
}

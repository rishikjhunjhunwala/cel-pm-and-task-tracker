import { api } from './api';
import { dates } from './format';
import { pb } from './pb';

export type Status = 'open' | 'in_progress' | 'waiting' | 'done' | 'closed' | 'dropped';
export const OPEN_FILTER = 'status != "closed" && status != "dropped"';

export interface Settings {
  windows: Record<string, number>;
  max_days: number;
  active_count: number;
  load_warning: number;
  commitment_target: number;
}

export interface Task {
  id: string;
  code: string;
  title: string;
  category: string;
  area: string;
  tags: string[];
  owner: string;
  support: string[];
  assigner: string;
  source: string;
  priority: 'P1' | 'P2' | 'P3';
  done_means: string;
  original_target: string;
  current_target: string;
  target_changes: number;
  status: Status;
  status_since: string;
  waiting_on: string;
  latest_update: string;
  latest_update_at: string;
  next_action: string;
  next_action_date: string;
  next_action_source: string;
  last_updated: string;
  rank: number;
  rank_override: number;
  created: string;
  ownerName: string;
  assignerName: string;
  categoryName: string;
  areaName: string;
  restricted: boolean;
}

export interface UserRef {
  id: string;
  name: string;
  department: string;
  active: boolean;
  role: string;
  manpower_access: boolean;
}
export interface Option {
  id: string;
  name: string;
  restricted?: boolean;
}
export interface PendingNextAction {
  id: string;
  text: string;
  due: string;
  outcome: string;
}
export interface Attachment {
  id: string;
  name: string;
  url: string;
}
export interface TaskEvent {
  id: string;
  type: string;
  source: 'owner' | 'assigner' | 'review' | 'system';
  actor: string;
  created: string;
  data: Record<string, any>;
}
export interface NextActionRow {
  id: string;
  text: string;
  due: string;
  source: string;
  outcome: string;
  created: string;
  owner: string;
}

const day = (s: unknown) => (s ? String(s).slice(0, 10) : '');
/** Autodate (real instant) -> IST calendar date, as the server does. */
export const istDate = (s: string) => (s ? dates.todayIST(Date.parse(s.replace(' ', 'T'))) : '');

export function normalizeTask(r: any): Task {
  const x = r.expand ?? {};
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    category: r.category,
    area: r.area,
    tags: Array.isArray(r.tags) ? r.tags : [],
    owner: r.owner || '',
    support: r.support ?? [],
    assigner: r.assigner,
    source: r.source,
    priority: r.priority,
    done_means: r.done_means,
    original_target: day(r.original_target),
    current_target: day(r.current_target),
    target_changes: r.target_changes || 0,
    status: r.status,
    status_since: day(r.status_since),
    waiting_on: r.waiting_on || '',
    latest_update: r.latest_update || '',
    latest_update_at: day(r.latest_update_at),
    next_action: r.next_action || '',
    next_action_date: day(r.next_action_date),
    next_action_source: r.next_action_source || '',
    last_updated: day(r.last_updated),
    rank: r.rank || 0,
    rank_override: r.rank_override || 0,
    created: istDate(r.created),
    ownerName: x.owner?.name ?? '',
    assignerName: x.assigner?.name ?? '',
    categoryName: x.category?.name ?? '',
    areaName: x.area?.name ?? '',
    restricted: !!x.category?.restricted,
  };
}

const EXPAND = 'owner,assigner,category,area';

let settingsCache: Promise<Settings> | null = null;

/** The settings record, loaded once and cached (clearSettingsCache after the admin saves it). */
export function fetchSettings(): Promise<Settings> {
  if (!settingsCache) {
    settingsCache = pb.collection('settings').getFullList().then((list) => {
      const s = list[0] as any;
      return {
        windows: s.windows,
        max_days: s.max_days,
        active_count: s.active_count,
        load_warning: s.load_warning,
        commitment_target: s.commitment_target,
      };
    });
    settingsCache.catch(() => { settingsCache = null; }); // retry on the next call
  }
  return settingsCache;
}
export function clearSettingsCache() {
  settingsCache = null;
}

export async function fetchTasks(filter: string): Promise<Task[]> {
  const rows = await pb.collection('tasks').getFullList({ filter, expand: EXPAND, sort: 'code' });
  return rows.map(normalizeTask);
}

export async function fetchTaskByCode(code: string): Promise<Task> {
  const r = await pb.collection('tasks').getFirstListItem(pb.filter('code = {:c}', { c: code }), { expand: EXPAND });
  return normalizeTask(r);
}

export async function fetchUsers(): Promise<UserRef[]> {
  const rows = await pb.collection('users').getFullList({ sort: 'name' });
  return rows.map((u: any) => ({
    id: u.id, name: u.name, department: u.department, active: !!u.active, role: u.role, manpower_access: !!u.manpower_access,
  }));
}

export async function fetchOptions(collection: 'categories' | 'areas'): Promise<Option[]> {
  const rows = await pb.collection(collection).getFullList({ sort: 'sort' });
  return rows
    .filter((c: any) => collection === 'areas' || c.active)
    .map((c: any) => ({ id: c.id, name: c.name, restricted: !!c.restricted }));
}

const toNextAction = (n: any): NextActionRow => ({
  id: n.id, text: n.text, due: day(n.due), source: n.source, outcome: n.outcome, created: n.created, owner: n.owner,
});

export async function fetchPendingNextAction(taskId: string): Promise<PendingNextAction | null> {
  const rows = await pb.collection('next_actions').getList(1, 1, {
    filter: pb.filter('task = {:t} && outcome = "pending"', { t: taskId }),
    sort: '-created',
  });
  const n = rows.items[0];
  return n ? { id: n.id, text: n.text, due: day(n.due), outcome: n.outcome } : null;
}

/** The user's own next actions from `from` on, plus every pending one (commitments panel). */
export async function fetchMyNextActions(userId: string, from: string): Promise<NextActionRow[]> {
  const rows = await pb.collection('next_actions').getFullList({
    filter: pb.filter('owner = {:u} && (due >= {:f} || outcome = "pending")', { u: userId, f: from }),
    sort: 'due',
  });
  return rows.map(toNextAction);
}

export async function fetchAttachments(taskId: string): Promise<Attachment[]> {
  const rows = await pb.collection('attachments').getFullList({ filter: pb.filter('task = {:t}', { t: taskId }) });
  const token = rows.length ? await pb.files.getToken() : '';
  return rows.map((a: any) => ({ id: a.id, name: a.file, url: pb.files.getURL(a, a.file, { token }) }));
}

export async function uploadAttachment(taskId: string, userId: string, file: File) {
  const form = new FormData();
  form.append('task', taskId);
  form.append('uploaded_by', userId);
  form.append('file', file);
  await pb.collection('attachments').create(form);
}

export async function fetchHistory(taskId: string): Promise<{ events: TaskEvent[]; nextActions: NextActionRow[] }> {
  const h = await api.get<{ events: any[]; nextActions: any[] }>(`/api/tt/tasks/${taskId}/history`);
  return {
    events: h.events.map((e) => ({ id: e.id, type: e.type, source: e.source, actor: e.actor, created: e.created, data: e.data ?? {} })),
    nextActions: h.nextActions.map(toNextAction),
  };
}

export interface OwnerLoad {
  open: number;
  active: number;
  overdue: number;
  threshold: number;
}

/** Counts of an owner's open tasks (server-side, so it does not depend on what the caller can see). */
export const fetchOwnerLoad = (userId: string) => api.get<OwnerLoad>(`/api/tt/users/${userId}/load`);

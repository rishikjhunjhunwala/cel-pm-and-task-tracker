import { api } from './api';
import { istDate } from './data';
import { dates } from './format';
import { pb } from './pb';

export interface ReviewFilters {
  departments: string[];
  category: string;
  priority: string;
  assigner: string;
  includeWaiting: boolean;
  includeDone: boolean;
  /** Owners ticked off as not present. */
  absent: string[];
}
export const EMPTY_FILTERS: ReviewFilters = {
  departments: [], category: '', priority: '', assigner: '', includeWaiting: false, includeDone: false, absent: [],
};
export const normalizeFilters = (f: Partial<ReviewFilters> | null | undefined): ReviewFilters => ({ ...EMPTY_FILTERS, ...(f ?? {}) });

export interface Person {
  id: string;
  name: string;
  department: string;
}
export interface MinutesEvent {
  id: string;
  taskId: string;
  code: string;
  title: string;
  ownerId: string;
  ownerName: string;
  type: string;
  source: string;
  actorName: string;
  at: string;
  data: Record<string, any>;
}
export interface Minutes {
  date: string;
  chair: Person;
  present: Person[];
  absent: Person[];
  filters: Partial<ReviewFilters>;
  presetName: string;
  events: MinutesEvent[];
  counts: { tasks: number; newTasks?: number; nextActions: number; targetChanges: number; remarks: number };
}
export interface Review {
  id: string;
  chair: string;
  presetName: string;
  filters: ReviewFilters;
  started: string;
  closed: string;
  summary: Minutes | null;
}
export interface Preset {
  id: string;
  name: string;
  owner: string;
  filters: ReviewFilters;
}

const day = (s: unknown) => (s ? String(s).slice(0, 10) : '');
const toReview = (r: any): Review => ({
  id: r.id, chair: r.chair, presetName: r.preset_name || '', filters: normalizeFilters(r.filters),
  started: day(r.started), closed: day(r.closed), summary: r.summary && r.summary.events ? r.summary : null,
});

/** The chair's unclosed review, if any (one at a time). */
export async function fetchOpenReview(userId: string): Promise<Review | null> {
  const rows = await pb.collection('reviews').getList(1, 1, { filter: pb.filter('chair = {:u} && closed = ""', { u: userId }) });
  return rows.items[0] ? toReview(rows.items[0]) : null;
}
// Minutes are served by /api/tt/reviews, which leaves out restricted (Manpower) entries for
// callers without access; the collection does not expose the stored summary.
export async function fetchReview(id: string): Promise<Review> {
  return toReview((await api.get<{ review: any }>(`/api/tt/reviews/${id}`)).review);
}
export async function fetchClosedReviews(from: string): Promise<Review[]> {
  const r = await api.get<{ reviews: any[] }>(`/api/tt/reviews?from=${encodeURIComponent(from)}`);
  return r.reviews.map(toReview);
}
export async function fetchPresets(userId: string): Promise<Preset[]> {
  const rows = await pb.collection('review_presets').getFullList({ filter: pb.filter('owner = {:u}', { u: userId }), sort: 'name' });
  return rows.map((p: any) => ({ id: p.id, name: p.name, owner: p.owner, filters: normalizeFilters(p.filters) }));
}
export const startReview = (filters: ReviewFilters, present: string[], presetName: string) =>
  api.post<{ review: any }>('/api/tt/reviews', { filters, present, presetName }).then((r) => toReview(r.review));
export const closeReview = (id: string, filters: ReviewFilters, present: string[]) =>
  api.post<{ minutes: Minutes }>(`/api/tt/reviews/${id}/close`, { filters, present });
export const savePreset = (name: string, filters: ReviewFilters, id?: string) =>
  api.post('/api/tt/review-presets', { id, name, filters });
export const deletePreset = (id: string) => api.del(`/api/tt/review-presets/${id}`);

export interface EntryInput {
  taskId: string;
  remark?: string;
  nextAction?: string;
  nextActionDate?: string;
  priority?: string;
  rankOverride?: number;
  /** The previous (pending) next action, when its date has come: kept or not (§12.7). */
  commitment?: 'kept' | 'not_kept';
}
export const postEntry = (reviewId: string, input: EntryInput) => api.post(`/api/tt/reviews/${reviewId}/entry`, input);

/** One row per aspect of an event: what changed, and the detail. */
export function eventRows(ev: MinutesEvent): { change: string; detail: string }[] {
  const d = ev.data;
  if (ev.type === 'created') {
    return [{ change: 'New task', detail: `${d.priority} · target ${dates.fmt(d.target)} · Done means: ${d.doneMeans}` }];
  }
  if (ev.type === 'review_remark') return [{ change: 'Remark', detail: d.remark }];
  if (ev.type === 'commitment') {
    return [{ change: 'Previous next action', detail: `${d.outcome === 'kept' ? '✓ Kept' : '✕ Not kept'}: ${d.text} (due ${dates.fmt(d.due)})` }];
  }
  if (ev.type === 'target_change') {
    return [{ change: `Target date (change ${d.changeNo})`, detail: `${dates.fmt(d.old)} → ${dates.fmt(d.new)} · ${d.remark}` }];
  }
  const rows: { change: string; detail: string }[] = [];
  if (d.nextAction) rows.push({ change: 'Agreed next action', detail: `${d.nextAction} · by ${dates.fmt(d.nextActionDate)}` });
  if (d.priority) rows.push({ change: 'Priority', detail: `${d.priority.from} → ${d.priority.to}` });
  if (d.rankOverride) rows.push({ change: 'Rank override', detail: `${d.rankOverride.from || 'none'} → ${d.rankOverride.to || 'none'}` });
  return rows;
}
export const eventDate = (ev: MinutesEvent) => istDate(ev.at);

/** Latest target change per task, from review or from the assigner. */
export interface TargetChange {
  taskId: string;
  review: string;
  date: string;
  old: string;
}
export async function fetchTargetChanges(): Promise<Record<string, TargetChange>> {
  const rows = await pb.collection('task_events').getFullList({ filter: 'type = "target_change"', sort: 'created' });
  const out: Record<string, TargetChange> = {};
  for (const e of rows as any[]) out[e.task] = { taskId: e.task, review: e.review || '', date: istDate(e.created), old: e.data?.old ?? '' };
  return out;
}

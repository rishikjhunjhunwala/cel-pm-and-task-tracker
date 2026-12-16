import type { Task } from '../lib/data';

/** Search over task code, title (PR/PO numbers, Rule 8.10) and tags; case-insensitive. */
export function matches(t: Task, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [t.code, t.title, ...t.tags].some((x) => String(x).toLowerCase().includes(s));
}

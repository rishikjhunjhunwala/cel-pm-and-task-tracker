import * as rulesNs from '@rules/rules.js';
import * as metricsNs from '@rules/metrics.js';
import * as sortingNs from '@rules/sorting.js';
import { dates } from './format';
import type { Settings, Task } from './data';

// The shared CommonJS rules, typed for the parts the screens use.
function cjs<T>(ns: unknown): T {
  const m = ns as { default?: T };
  return (m.default ?? m) as T;
}

export interface FieldError {
  field: string;
  msg: string;
}
export interface NextActionLike {
  outcome: string;
  due: string;
}

export const rules = cjs<{
  isVague(text: string): boolean;
  nextActionCap(t: Task, today: string, s: Settings): string;
  targetChangeCap(t: Task, today: string, s: Settings): string;
  needsCommitmentMark(t: Task, na: NextActionLike | null, today: string): boolean;
  validateUpdate(t: Task, na: NextActionLike | null, input: Record<string, unknown>, today: string, s: Settings): { ok: boolean; errors: FieldError[] };
  validateNewTask(input: Record<string, unknown>, today: string, s: Settings): { ok: boolean; errors: FieldError[] };
  isTargetPassed(t: Task, today: string): boolean;
}>(rulesNs);

export const metrics = cjs<{
  daysOverdue(t: Task, today: string): number;
  updateStatus(t: Task, today: string, s: Settings): 'on_time' | 'due' | 'late';
  commitmentKept(nas: { outcome: string; due: string }[], from: string, to: string): { due: number; kept: number; pct: number | null };
}>(metricsNs);

export const sorting = cjs<{
  compareForReview(a: Task, b: Task, today: string, s: Settings): number;
}>(sortingNs);

export const sortForReview = (tasks: Task[], today: string, s: Settings) =>
  [...tasks].sort((a, b) => sorting.compareForReview(a, b, today, s));

export const todayNow = () => dates.todayIST(Date.now());

/** Monday of the week containing d (commitment-kept "this week"). */
export function weekStart(d: string): string {
  let x = d;
  while (!dates.isMonday(x)) x = dates.addDays(x, -1);
  return x;
}

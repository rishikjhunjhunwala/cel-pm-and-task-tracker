declare module '@rules/dates.js' {
  export function todayIST(nowMs: number): string;
  export function addDays(d: string, n: number): string;
  export function diffDays(a: string, b: string): number;
  export function maxDate(a: string, b: string): string;
  export function fmt(d: string): string;
  export function fmtShort(d: string): string;
  export function signedDays(n: number): string;
  export function isMonday(d: string): boolean;
}
declare module '@rules/rules.js';
declare module '@rules/metrics.js';
declare module '@rules/sorting.js';

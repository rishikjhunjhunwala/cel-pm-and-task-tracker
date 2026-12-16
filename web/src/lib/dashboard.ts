import { api } from './api';

export interface Kept { due: number; kept: number; pct: number | null }
export interface DashboardData {
  today: string;
  departments: string[];
  target: number;
  buckets: string[];
  headline: {
    open: { value: number; prev: number | null };
    overdue: { count: number; pct: number | null; prevCount: number | null; prevPct: number | null };
    kept: Kept & { prevPct: number | null };
    opened: { value: number; prev: number };
    closed: { value: number; prev: number };
  };
  loadByPerson: { owner: string; name: string; total: number; buckets: Record<string, number> }[];
  keptByPerson: { owner: string; name: string; week: Kept; fourWeek: Kept }[];
  openedClosed12w: { week: string; start: string; opened: number; closed: number }[];
  overduePct12w: { week: string; start: string; pct: number | null }[];
  byCategory: { category: string; open: number; overdue: number }[];
  waitingOn: { label: string; count: number }[];
  oldestOverdue: { id: string; code: string; title: string; owner: string; ownerName: string; priority: string; days: number }[];
}

export const fetchDashboard = (departments: string[]) =>
  api.get<DashboardData>(`/api/tt/dashboard${departments.length ? `?departments=${departments.join(',')}` : ''}`);

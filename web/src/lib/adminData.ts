import { api } from './api';
import { pb } from './pb';
import type { ImportRow } from './userFile';

export interface AdminUser {
  id: string;
  emp_code: string;
  name: string;
  username: string;
  email: string;
  department: string;
  role: 'user' | 'hod' | 'admin';
  manpower_access: boolean;
  active: boolean;
  locked: boolean;
  must_change_password: boolean;
}
export type RowStatus = 'ready' | 'error' | 'duplicate' | 'exists';
export interface RowResult {
  row: number;
  status: RowStatus;
  msg: string;
}
export interface Created {
  id: string;
  username: string;
  tempPassword: string;
}
export interface ImportResult {
  created: Created[];
  skipped: RowResult[];
  aborted?: boolean;
}
export interface MailStatus {
  enabled: boolean;
  host: string;
  senderAddress: string;
}
export interface Dept {
  id: string;
  name: string;
  shared_visibility: boolean;
}
export interface Category {
  id: string;
  name: string;
  kind: string;
  restricted: boolean;
  active: boolean;
}
export interface Preset {
  id: string;
  name: string;
}
export interface ThresholdSettings {
  id: string;
  windows: { P1: number; P2: number; P3: number };
  escalate_multiplier: number;
  max_days: number;
  active_count: number;
  load_warning: number;
  commitment_target: number;
  digest_hour_ist: number;
  e1_days: { P1: number; P2: number; P3: number };
  e4_days: number;
  f2_days: number;
  f3_days: number;
}

export const fetchAdminUsers = async () => (await api.get<{ users: AdminUser[] }>('/api/tt/admin/users')).users;
export const checkRows = async (rows: ImportRow[]) => (await api.post<{ results: RowResult[] }>('/api/tt/users/import/check', { rows })).results;
export const importUsers = (rows: ImportRow[], mode: 'ready_only' | 'all_or_nothing', sendWelcome: boolean) =>
  api.post<ImportResult>('/api/tt/users/import', { rows, mode, sendWelcome });
export const fetchMailStatus = () => api.get<MailStatus>('/api/tt/admin/mail-status');

export const fetchDepartments = async (): Promise<Dept[]> =>
  (await pb.collection('departments').getFullList({ sort: 'name' })).map((d: any) => ({ id: d.id, name: d.name, shared_visibility: !!d.shared_visibility }));
export const fetchCategories = async (): Promise<Category[]> =>
  (await pb.collection('categories').getFullList({ sort: 'kind,sort,name' })).map((c: any) => ({
    id: c.id, name: c.name, kind: c.kind, restricted: !!c.restricted, active: !!c.active,
  }));
export const fetchPresets = async (): Promise<Preset[]> =>
  (await pb.collection('review_presets').getFullList({ sort: 'name' })).map((p: any) => ({ id: p.id, name: p.name }));
export async function fetchThresholds(): Promise<ThresholdSettings> {
  const s: any = (await pb.collection('settings').getFullList())[0];
  return {
    id: s.id, windows: s.windows, escalate_multiplier: s.escalate_multiplier, max_days: s.max_days, active_count: s.active_count,
    load_warning: s.load_warning, commitment_target: s.commitment_target, digest_hour_ist: s.digest_hour_ist,
    e1_days: s.e1_days, e4_days: s.e4_days, f2_days: s.f2_days, f3_days: s.f3_days,
  };
}

import type { Task } from '../lib/data';

/** Test fixture: a task with sensible defaults. */
export const task = (x: Partial<Task> = {}): Task => ({
  id: 'tk1', code: 'T-0137', title: 'RCA – L2 main cylinder seal leak', category: 'c1', area: 'a1', tags: [],
  owner: 'u-owner', support: [], assigner: 'u-assigner', source: 'breakdown', priority: 'P2',
  done_means: 'Root cause confirmed with evidence', original_target: '2026-12-30', current_target: '2026-12-30',
  target_changes: 0, status: 'open', status_since: '2026-12-11', waiting_on: '', latest_update: '', latest_update_at: '',
  next_action: '', next_action_date: '', next_action_source: '', last_updated: '', rank: 1, rank_override: 0,
  created: '2026-12-11', ownerName: 'S. Pal', assignerName: 'R. Das', categoryName: 'Breakdown / RCA', areaName: 'Line 2', restricted: false,
  ...x,
});

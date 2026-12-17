import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import { MyTasks } from './MyTasks';
import { task } from './testData';

const filters: string[] = [];
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u-me', name: 'Me', role: 'user' } }) }));
vi.mock('../lib/shared', async (orig) => ({ ...(await orig<typeof import('../lib/shared')>()), todayNow: () => '2026-12-16' }));
vi.mock('../lib/data', async (orig) => ({
  ...(await orig<typeof import('../lib/data')>()),
  fetchSettings: async () => ({ windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 }),
  fetchMyNextActions: async () => [],
  fetchTasks: async (filter: string) => {
    filters.push(filter);
    if (filter.includes('support ?=')) {
      return [
        task({ id: 's1', code: 'T-0201', title: 'Calibrate furnace thermocouples', owner: 'u-other', ownerName: 'K. Roy', priority: 'P1', support: ['u-me'], rank: 1, current_target: '2026-12-28', original_target: '2026-12-28', last_updated: '2026-12-15' }),
        task({ id: 's2', code: 'T-0202', title: 'Spare gearbox quotation', owner: 'u-other', ownerName: 'K. Roy', priority: 'P3', support: ['u-me'], rank: 2, current_target: '2026-12-10', original_target: '2026-12-10' }),
      ];
    }
    return [task({ id: 'm1', code: 'T-0100', title: 'My own pump job', owner: 'u-me', rank: 1, last_updated: '2026-12-15' })];
  },
}));

describe('MyTasks', () => {
  test('lists tasks I support apart, marked Support, sorted for review, not in my counts', async () => {
    render(<MemoryRouter><MyTasks /></MemoryRouter>);
    const section = await screen.findByRole('region', { name: 'Tasks I support' });
    expect(filters.some((f) => f.includes('support ?= "u-me"'))).toBe(true);
    const titles = within(section).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(['Spare gearbox quotation', 'Calibrate furnace thermocouples']); // overdue first
    expect(within(section).getAllByText('Support')).toHaveLength(2);
    expect(within(section).getAllByText('Owner: K. Roy')).toHaveLength(2);
    // own counts: one task, one active
    expect(screen.getByRole('button', { name: 'All 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Active 1' })).toBeTruthy();
    expect(screen.getByText('My own pump job')).toBeTruthy();
  });
});

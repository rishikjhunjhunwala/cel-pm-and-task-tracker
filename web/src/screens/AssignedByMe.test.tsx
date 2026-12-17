import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import { AssignedByMe } from './AssignedByMe';
import { task } from './testData';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u-assigner', role: 'user' } }) }));
vi.mock('../lib/shared', async (orig) => ({ ...(await orig<typeof import('../lib/shared')>()), todayNow: () => '2026-12-16' }));
vi.mock('../lib/data', async (orig) => ({
  ...(await orig<typeof import('../lib/data')>()),
  fetchSettings: async () => ({ windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 }),
  fetchTasks: async () => [
    task({ id: 'p', code: 'T-0001', title: 'Target passed task', current_target: '2026-12-10', original_target: '2026-12-30', last_updated: '2026-12-15' }),
    task({ id: 'u', code: 'T-0002', title: 'Unassigned task', owner: '', ownerName: '', last_updated: '2026-12-15' }),
    task({ id: 'k', code: 'T-0003', title: 'On track task', current_target: '2026-12-29', original_target: '2026-12-29', last_updated: '2026-12-15', next_action_date: '2026-12-18' }),
  ],
}));

const card = (title: string) => screen.getByRole('link', { name: title }).closest('article') as HTMLElement;

describe('AssignedByMe', () => {
  test('Target passed and Unassigned cards offer Drop and Add remark', async () => {
    render(<MemoryRouter><AssignedByMe /></MemoryRouter>);
    await screen.findByText('Target passed task');
    for (const [title, code] of [['Target passed task', 'T-0001'], ['Unassigned task', 'T-0002']]) {
      const c = within(card(title));
      expect(c.getByRole('link', { name: 'Drop' }).getAttribute('href')).toBe(`/t/${code}?do=drop`);
      expect(c.getByRole('link', { name: 'Add remark' }).getAttribute('href')).toBe(`/t/${code}?do=remark`);
    }
    expect(within(card('On track task')).queryByRole('link', { name: 'Drop' })).toBeNull();
  });
});

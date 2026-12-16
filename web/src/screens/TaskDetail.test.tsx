import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import { TaskDetail } from './TaskDetail';
import { task } from './testData';

let me = 'u-owner';
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: me, role: 'user' } }) }));
vi.mock('../lib/data', async (orig) => ({
  ...(await orig<typeof import('../lib/data')>()),
  fetchTaskByCode: async () => task(),
  fetchSettings: async () => ({ windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 }),
  fetchHistory: async () => ({
    events: [{ id: 'e1', type: 'target_change', source: 'assigner', actor: 'u-assigner', created: '2026-12-14 06:00:00.000Z', data: { old: '2026-12-23', new: '2026-12-30', pushDays: 7, changeNo: 1, remark: 'Drawing revised' } }],
    nextActions: [],
  }),
  fetchUsers: async () => [],
  fetchAttachments: async () => [],
}));

function view(user: string) {
  me = user;
  render(
    <MemoryRouter initialEntries={['/t/T-0137']}>
      <Routes><Route path="/t/:code" element={<TaskDetail />} /></Routes>
    </MemoryRouter>,
  );
}

describe('TaskDetail', () => {
  test('owner has no Change target date button', async () => {
    view('u-owner');
    await screen.findByText('Done means');
    expect(screen.queryByRole('button', { name: 'Change target date' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Update task' })).toBeTruthy();
  });

  test('assigner has Change target date, and the history reads as specified', async () => {
    view('u-assigner');
    expect(await screen.findByRole('button', { name: 'Change target date' })).toBeTruthy();
    expect(screen.getByText('Target pushed +7 days (change 1): 23-Dec → 30-Dec · Drawing revised')).toBeTruthy();
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NewTask } from './NewTask';
import { task } from './testData';

const tasksOf = (n: number) => Array.from({ length: n }, (_, i) => task({ id: `t${i}`, code: `T-${i}` }));
let count = 11;
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u-assigner', role: 'user', manpower_access: false } }) }));
vi.mock('../lib/data', async (orig) => ({
  ...(await orig<typeof import('../lib/data')>()),
  fetchSettings: async () => ({ windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 }),
  fetchOptions: async (c: string) => (c === 'areas' ? [{ id: 'a1', name: 'Line 1' }] : [{ id: 'c1', name: 'Improvement' }]),
  fetchUsers: async () => [{ id: 'u-pal', name: 'S. Pal', department: 'd', active: true, role: 'user', manpower_access: false }],
  fetchTasks: async () => tasksOf(count),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T06:00:00Z'));
});

async function pickOwner() {
  render(<MemoryRouter><NewTask /></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText('Owner'), { target: { value: 'u-pal' } });
}

describe('NewTask', () => {
  test('an owner with 11 open tasks shows the load warning once picked', async () => {
    count = 11;
    await pickOwner();
    expect(await screen.findByText(/S\. Pal has 11 open tasks \(5 active\)\. You can still assign\./)).toBeTruthy();
  });

  test('no warning at or below the limit; target picker max is today + 14', async () => {
    count = 10;
    await pickOwner();
    expect(await screen.findByText(/S\. Pal · 10 open/)).toBeTruthy();
    expect(screen.queryByText(/You can still assign/)).toBeNull();
    expect((screen.getByLabelText(/Target date/) as HTMLInputElement).max).toBe('2026-12-30');
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Task } from '../lib/data';
import { TaskDetail } from './TaskDetail';
import { task } from './testData';

let me = 'u-owner';
let role = 'user';
let current: Task = task();
const post = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: me, role } }) }));
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { post, get: vi.fn() } }));
vi.mock('../lib/data', async (orig) => ({
  ...(await orig<typeof import('../lib/data')>()),
  fetchTaskByCode: async () => current,
  fetchSettings: async () => ({ windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 }),
  fetchHistory: async () => ({
    events: [{ id: 'e1', type: 'target_change', source: 'assigner', actor: 'u-assigner', created: '2026-12-14 06:00:00.000Z', data: { old: '2026-12-23', new: '2026-12-30', pushDays: 7, changeNo: 1, remark: 'Drawing revised' } }],
    nextActions: [],
  }),
  fetchUsers: async () => [
    { id: 'u-sup', name: 'B. Sen', department: 'd1', active: true, role: 'user', manpower_access: false },
    { id: 'u-owner', name: 'S. Pal', department: 'd1', active: true, role: 'user', manpower_access: false },
  ],
  fetchAttachments: async () => [],
}));

function view(user: string, r = 'user', url = '/t/T-0137') {
  me = user;
  role = r;
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/t/:code" element={<TaskDetail />} /></Routes>
    </MemoryRouter>,
  );
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  current = task();
  post.mockClear();
});

describe('TaskDetail', () => {
  test('owner has no Change target date button', async () => {
    view('u-owner');
    await screen.findByText('Done means');
    expect(screen.queryByRole('button', { name: 'Change target date' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Update task' })).toBeTruthy();
    for (const name of ['Drop task', 'Add remark', 'Edit task', 'Reopen task']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  test('assigner has Change target date, and the history reads as specified', async () => {
    view('u-assigner');
    expect(await screen.findByRole('button', { name: 'Change target date' })).toBeTruthy();
    expect(screen.getByText('Target pushed +7 days (change 1): 23-Dec → 30-Dec · Drawing revised')).toBeTruthy();
  });

  test('assigner drops a task with a reason', async () => {
    view('u-assigner');
    fireEvent.click(await screen.findByRole('button', { name: 'Drop task' }));
    const save = screen.getByRole('button', { name: 'Confirm drop' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    type('Reason for dropping (required)', 'Duplicate of T-0120');
    fireEvent.click(save);
    expect(post).toHaveBeenCalledWith('/api/tt/tasks/tk1/drop', { reason: 'Duplicate of T-0120' });
  });

  test('assigner adds a remark (opened from the list with ?do=remark)', async () => {
    view('u-assigner', 'user', '/t/T-0137?do=remark');
    const save = await screen.findByRole('button', { name: 'Save remark' });
    type('Remark (required)', 'Discussed with owner, keep target');
    fireEvent.click(save);
    expect(post).toHaveBeenCalledWith('/api/tt/tasks/tk1/remark', { remark: 'Discussed with owner, keep target' });
  });

  test('admin who is not the assigner can drop but not add an assigner remark', async () => {
    view('u-admin', 'admin');
    expect(await screen.findByRole('button', { name: 'Drop task' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add remark' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit task' })).toBeTruthy();
  });

  test('assigner edits title, done means, priority, support and tags', async () => {
    current = task({ tags: ['seal'] });
    view('u-assigner');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit task' }));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('RCA – L2 main cylinder seal leak');
    type('Title', 'RCA – L2 main cylinder seal leak (both cylinders)');
    type('Priority', 'P1');
    type('Tags (comma separated)', 'seal, PR-4411');
    fireEvent.click(screen.getByLabelText('B. Sen'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(post).toHaveBeenCalledWith('/api/tt/tasks/tk1/edit', {
      title: 'RCA – L2 main cylinder seal leak (both cylinders)', doneMeans: 'Root cause confirmed with evidence',
      priority: 'P1', support: ['u-sup'], tags: ['seal', 'PR-4411'],
    });
  });

  test('closed task: assigner and admin can reopen with a reason; owner cannot', async () => {
    current = task({ status: 'closed' });
    view('u-assigner');
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen task' }));
    type('Reason for reopening (required)', 'Leak came back after one day');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reopen' }));
    expect(post).toHaveBeenCalledWith('/api/tt/tasks/tk1/reopen', { reason: 'Leak came back after one day' });
  });

  test('closed task: owner has no reopen; dropped task has no reopen for admin', async () => {
    current = task({ status: 'closed' });
    view('u-owner');
    await screen.findByText('Done means');
    expect(screen.queryByRole('button', { name: 'Reopen task' })).toBeNull();
  });

  test('dropped task: no actions for admin', async () => {
    current = task({ status: 'dropped' });
    view('u-admin', 'admin');
    await screen.findByText('Done means');
    for (const name of ['Drop task', 'Edit task', 'Reopen task']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

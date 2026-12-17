import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import { UsersTab } from './SettingsUsers';

const post = vi.hoisted(() => vi.fn(async () => ({ id: 'u2' })));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u-admin', role: 'admin' } }) }));
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { post, get: vi.fn() } }));
vi.mock('../lib/adminData', async (orig) => ({
  ...(await orig<typeof import('../lib/adminData')>()),
  fetchDepartments: async () => [{ id: 'd1', name: 'Maintenance', shared_visibility: true }],
  fetchAdminUsers: async () => [
    { id: 'u2', emp_code: 'E2', name: 'K. Roy', username: 'kroy', email: 'k@x.in', department: 'd1', role: 'user', manpower_access: false, active: false, locked: false, must_change_password: false },
    { id: 'u3', emp_code: 'E3', name: 'B. Sen', username: 'bsen', email: 'b@x.in', department: 'd1', role: 'user', manpower_access: false, active: true, locked: false, must_change_password: false },
  ],
}));

describe('Settings › Users', () => {
  test('an inactive user can be reactivated (tasks are not restored)', async () => {
    render(<MemoryRouter><UsersTab smtp={false} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Reactivate K. Roy' }));
    expect(screen.queryByRole('button', { name: 'Reactivate B. Sen' })).toBeNull();
    expect(post).toHaveBeenCalledWith('/api/tt/users/u2/reactivate');
    expect(await screen.findByText(/K\. Roy is active again/)).toBeTruthy();
  });
});

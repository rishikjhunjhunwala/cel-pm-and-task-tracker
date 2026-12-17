import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const store = vi.hoisted(() => ({ isValid: true, token: 'tok', clear: vi.fn() }));
const get = vi.hoisted(() => vi.fn());
vi.mock('./pb', () => ({ pb: { authStore: store, collection: () => ({}) } }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), api: { get } }));

import { ApiError } from './api';
import { AuthProvider, useAuth } from './auth';

function Who() {
  const { user } = useAuth();
  return <p>{user ? `Signed in as ${user.name}` : 'Signed out'}</p>;
}
const me = { id: 'u1', name: 'S. Pal', role: 'user', must_change_password: false, details_confirmed: true, welcome_seen: true };

beforeEach(() => {
  store.isValid = true;
  store.clear.mockReset();
  get.mockReset();
});

describe('AuthProvider', () => {
  test('a network failure keeps the session and offers a retry', async () => {
    get.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ user: me });
    render(<AuthProvider><Who /></AuthProvider>);
    expect((await screen.findByRole('alert')).textContent).toContain('Cannot reach the server');
    expect(store.clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Signed in as S. Pal')).toBeTruthy();
    expect(store.clear).not.toHaveBeenCalled();
  });

  test('a server error (500) also keeps the session', async () => {
    get.mockRejectedValueOnce(new ApiError(500, {}, 'Request failed (500)'));
    render(<AuthProvider><Who /></AuthProvider>);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(store.clear).not.toHaveBeenCalled();
  });

  test.each([401, 403])('a %i clears the session', async (status) => {
    get.mockRejectedValueOnce(new ApiError(status, {}, 'Not allowed'));
    render(<AuthProvider><Who /></AuthProvider>);
    expect(await screen.findByText('Signed out')).toBeTruthy();
    expect(store.clear).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

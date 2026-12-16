import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import { ImportUsers } from './ImportUsers';

const CSV = 'Employee code,Full name,Username,Email,Department,Role,Manpower access\nE-1,A One,a.one,a@x.io,Stores,User,N\nE-2,B Two,b.two,bad,Stores,User,N\nE-1,A One,a.one2,a2@x.io,Stores,User,N\n';
const imp = vi.fn();
vi.mock('../lib/adminData', () => ({
  fetchMailStatus: async () => ({ enabled: false, host: '', senderAddress: '' }),
  checkRows: async () => [
    { row: 2, status: 'ready', msg: '' }, { row: 3, status: 'error', msg: 'invalid email' }, { row: 4, status: 'duplicate', msg: 'Duplicate of row 2' },
  ],
  importUsers: (...a: unknown[]) => imp(...a),
}));

async function upload() {
  render(<MemoryRouter><ImportUsers /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText(/Upload filled template/), { target: { files: [new File([CSV], 'users.csv', { type: 'text/csv' })] } });
  await screen.findByText('1 ready');
}

describe('ImportUsers', () => {
  test('shows the server verdict per row; the button counts ready rows; all-or-nothing holds the import', async () => {
    await upload();
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByText('Error')).toBeTruthy();
    expect(screen.getByText('Duplicate', { selector: '.badge' })).toBeTruthy();
    const btn = screen.getByRole('button', { name: 'Import 1 user' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(screen.getByLabelText('Import nothing until every row is ready'));
    expect(btn.disabled).toBe(true);
    expect(screen.getByText(/Nothing will be imported until the 2 row/)).toBeTruthy();
  });

  test('with email off, created users get a one-time temporary password view', async () => {
    imp.mockResolvedValue({ created: [{ id: 'u1', username: 'a.one', tempPassword: 'Tmp-pass-12' }], skipped: [] });
    await upload();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 user' }));
    expect(await screen.findByText('Tmp-pass-12')).toBeTruthy();
    expect(imp).toHaveBeenCalledWith(expect.any(Array), 'ready_only', false);
    fireEvent.click(screen.getByRole('button', { name: /hide passwords/ }));
    await waitFor(() => expect(screen.queryByText('Tmp-pass-12')).toBeNull());
  });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { UpdateTask } from './UpdateTask';
import { task } from './testData';

const post = vi.fn();
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { get: vi.fn(), post: (...a: unknown[]) => post(...a) } }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'u-owner', name: 'S. Pal', role: 'user' } }) }));
vi.mock('../lib/data', async (orig) => ({
  ...(await orig<typeof import('../lib/data')>()),
  fetchTaskByCode: async () => task({ priority: 'P1', current_target: '2026-12-18', original_target: '2026-12-18' }),
  fetchSettings: async () => ({ windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 }),
  fetchPendingNextAction: async () => null,
  fetchAttachments: async () => [],
  uploadAttachment: vi.fn(),
}));

function open() {
  render(
    <MemoryRouter initialEntries={['/t/T-0137/update']}>
      <Routes>
        <Route path="/t/:code/update" element={<UpdateTask />} />
        <Route path="/my" element={<p>My tasks page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const GOOD = 'Seal collected, scoring marks found on the rod';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T06:00:00Z'));
  post.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('UpdateTask', () => {
  test('date picker max is the next-action cap (P1: 2 days, here also the target)', async () => {
    open();
    const date = (await screen.findByLabelText('Next action date')) as HTMLInputElement;
    expect(date.max).toBe('2026-12-18');
    expect(screen.getByText('P1: within 2 days, by 18-Dec-2026')).toBeTruthy();
  });

  test('vague text shows the message and disables Save', async () => {
    open();
    await screen.findByLabelText('Latest update – what was done');
    type('Latest update – what was done', GOOD);
    type('Next action', 'Measure the rod in the tool room');
    type('Next action date', '2026-12-17');
    expect((screen.getByRole('button', { name: 'Save update' }) as HTMLButtonElement).disabled).toBe(false);
    type('Latest update – what was done', 'pending');
    expect(screen.getByText(/are not accepted/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save update' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('a failed save keeps every field and shows the banner', async () => {
    post.mockRejectedValue(new TypeError('Failed to fetch'));
    open();
    await screen.findByLabelText('Latest update – what was done');
    type('Latest update – what was done', GOOD);
    type('Next action', 'Measure the rod in the tool room');
    type('Next action date', '2026-12-17');
    fireEvent.click(screen.getByRole('button', { name: 'Save update' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved – check connection and try again');
    expect((screen.getByLabelText('Latest update – what was done') as HTMLTextAreaElement).value).toBe(GOOD);
    expect((screen.getByLabelText('Next action') as HTMLTextAreaElement).value).toBe('Measure the rod in the tool room');
    expect((screen.getByLabelText('Next action date') as HTMLInputElement).value).toBe('2026-12-17');
    expect(screen.queryByText('My tasks page')).toBeNull();
  });

  test('server field errors appear next to the field', async () => {
    const { ApiError } = await import('../lib/api');
    post.mockRejectedValue(new ApiError(400, { nextActionDate: 'Next action date must be on or before 18-Dec-2026' }, 'x'));
    open();
    await screen.findByLabelText('Latest update – what was done');
    type('Latest update – what was done', GOOD);
    type('Next action', 'Measure the rod in the tool room');
    type('Next action date', '2026-12-17');
    fireEvent.click(screen.getByRole('button', { name: 'Save update' }));
    await waitFor(() => expect(screen.getByText('Next action date must be on or before 18-Dec-2026')).toBeTruthy());
  });
});

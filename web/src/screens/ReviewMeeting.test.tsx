import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { NextActionRow } from '../lib/data';
import { ReviewRow } from './ReviewMeeting';
import { task } from './testData';

const postEntry = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../lib/reviews', async (orig) => ({ ...(await orig<typeof import('../lib/reviews')>()), postEntry }));

const today = '2026-12-20';
const settings = { windows: { P1: 2, P2: 5, P3: 9 }, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 };
const na = (due: string): NextActionRow => ({ id: 'n1', text: 'Order impeller and seal kit', due, source: 'owner', outcome: 'pending', created: '2026-12-16 06:00:00.000Z', owner: 'u-owner' });

function row(nas: NextActionRow[]) {
  const ctx = {
    review: { id: 'rv1', chair: 'u-chair', presetName: '', filters: {} as any, started: today, closed: '', summary: null },
    settings, today, userId: 'u-chair', deptName: () => 'Maintenance', nasOf: () => nas, onSaved: vi.fn(), onTarget: vi.fn(),
  };
  render(<MemoryRouter><table><tbody><ReviewRow task={task({ current_target: '2026-12-28', original_target: '2026-12-28' })} ctx={ctx} /></tbody></table></MemoryRouter>);
}
const fill = () => {
  fireEvent.change(screen.getByLabelText('Agreed next action'), { target: { value: 'Raise PR for impeller today' } });
  fireEvent.change(screen.getByLabelText('Agreed next action date'), { target: { value: '2026-12-21' } });
};

beforeEach(() => postEntry.mockClear());

describe('review row: kept or not?', () => {
  test('a pending next action whose date has passed must be marked before a new one is agreed', () => {
    row([na('2026-12-17')]);
    fill();
    const save = screen.getByRole('button', { name: 'Save entry' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Not kept'));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(postEntry).toHaveBeenCalledWith('rv1', expect.objectContaining({ taskId: 'tk1', nextAction: 'Raise PR for impeller today', nextActionDate: '2026-12-21', commitment: 'not_kept' }));
  });

  test('no Kept / Not kept control while the pending next action is not yet due', () => {
    row([na('2026-12-22')]);
    expect(screen.queryByLabelText('Kept')).toBeNull();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));
    expect(postEntry).toHaveBeenCalledWith('rv1', expect.not.objectContaining({ commitment: expect.anything() }));
  });
});

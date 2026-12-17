import { describe, expect, test, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('./pb', () => ({ pb: { collection: () => { throw new Error('minutes must not be read from the collection'); } } }));
vi.mock('./api', () => ({ api: { get, post: vi.fn(), del: vi.fn() } }));

import { eventRows, fetchClosedReviews, fetchReview } from './reviews';

const summary = { date: '2026-12-16', chair: { id: 'c', name: 'Chair', department: 'M' }, present: [], absent: [], filters: {}, presetName: '', events: [], counts: { tasks: 0, nextActions: 0, targetChanges: 0, remarks: 0 } };

describe('minutes come from the filtering endpoint', () => {
  test('fetchReview and fetchClosedReviews use /api/tt/reviews', async () => {
    get.mockResolvedValueOnce({ review: { id: 'r1', chair: 'c', preset_name: '', filters: {}, started: '2026-12-16 00:00:00.000Z', closed: '2026-12-16 00:00:00.000Z', summary } });
    const r = await fetchReview('r1');
    expect(get).toHaveBeenLastCalledWith('/api/tt/reviews/r1');
    expect(r.summary?.chair.name).toBe('Chair');
    get.mockResolvedValueOnce({ reviews: [] });
    await fetchClosedReviews('2026-09-15');
    expect(get).toHaveBeenLastCalledWith('/api/tt/reviews?from=2026-09-15');
  });
  test('a commitment marked in review is a row of the minutes', () => {
    const rows = eventRows({ id: 'e', taskId: 't', code: 'T-1', title: 'x', ownerId: 'o', ownerName: 'O', type: 'commitment', source: 'review', actorName: 'C', at: '', data: { outcome: 'not_kept', text: 'Order impeller', due: '2026-12-17' } });
    expect(rows).toEqual([{ change: 'Previous next action', detail: '✕ Not kept: Order impeller (due 17-Dec-2026)' }]);
  });
});

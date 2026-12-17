import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { task } from '../screens/testData';
import { History } from './History';

describe('History', () => {
  test('an edit lists old -> new per field', () => {
    const ev = {
      id: 'e1', type: 'edit', source: 'assigner' as const, actor: 'u-a', created: '2026-12-16 06:00:00.000Z',
      data: { changes: { title: { from: 'Old title', to: 'New title' }, priority: { from: 'P2', to: 'P1' }, support: { from: [], to: ['u-s'] }, tags: { from: ['a'], to: ['a', 'b'] } } },
    };
    render(<History task={task()} events={[ev]} nextActions={[]} names={{ 'u-a': 'R. Das', 'u-s': 'B. Sen' }} />);
    expect(screen.getByText('Title: Old title → New title')).toBeTruthy();
    expect(screen.getByText('Priority: P2 → P1')).toBeTruthy();
    expect(screen.getByText('Support: — → B. Sen')).toBeTruthy();
    expect(screen.getByText('Tags: a → a, b')).toBeTruthy();
  });
});

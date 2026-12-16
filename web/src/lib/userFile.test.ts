import { describe, expect, test } from 'vitest';
import { FileProblem, MAX_BYTES, MAX_ROWS, parseUserFile, rowsFromSheet, TEMPLATE_COLUMNS } from './userFile';

const HEAD = [...TEMPLATE_COLUMNS];
const ROW = ['E-1', ' Asha Rao ', 'a.rao', 'asha@example.com', 'Stores', 'HOD', 'y'];

describe('rowsFromSheet', () => {
  test('maps columns by header name in any order and trims cells', () => {
    const swapped = [[...HEAD].reverse(), [...ROW].reverse()];
    expect(rowsFromSheet(swapped)).toEqual([
      { empCode: 'E-1', name: 'Asha Rao', username: 'a.rao', email: 'asha@example.com', department: 'Stores', role: 'HOD', manpower: 'y' },
    ]);
  });

  test('a missing column is named; empty and oversized files are refused with a message', () => {
    expect(() => rowsFromSheet([HEAD.slice(0, 6), ROW.slice(0, 6)])).toThrow(/Manpower access/);
    expect(() => rowsFromSheet([HEAD, ['', '', '', '', '', '', '']])).toThrow(FileProblem);
    const many = [HEAD, ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => ['E-' + i, 'N', 'u' + i, 'e@x.io', 'Stores', 'User', 'N'])];
    expect(() => rowsFromSheet(many)).toThrow(/at most 500/);
    expect(rowsFromSheet(many.slice(0, MAX_ROWS + 1))).toHaveLength(MAX_ROWS);
  });

  test('trailing blank rows are dropped, blank rows in the middle stay (so row numbers match the sheet)', () => {
    const blank = ['', '', '', '', '', '', ''];
    expect(rowsFromSheet([HEAD, ROW, blank, ROW, blank, blank])).toHaveLength(3);
  });
});

describe('parseUserFile', () => {
  test('reads a CSV', async () => {
    const csv = `${HEAD.join(',')}\nE-9,Ravi Nair,r.nair,ravi@example.com,Quality,User,N\n`;
    const rows = await parseUserFile(new File([csv], 'users.csv', { type: 'text/csv' }));
    expect(rows).toEqual([{ empCode: 'E-9', name: 'Ravi Nair', username: 'r.nair', email: 'ravi@example.com', department: 'Quality', role: 'User', manpower: 'N' }]);
  });

  test('refuses other file types and files over 1 MB before reading them', async () => {
    await expect(parseUserFile(new File(['x'], 'users.pdf'))).rejects.toThrow(/\.xlsx or \.csv/);
    const big = new File([new Uint8Array(MAX_BYTES + 1)], 'users.xlsx');
    await expect(parseUserFile(big)).rejects.toThrow(/1 MB/);
  });
});

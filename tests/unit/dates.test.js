import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const d = require('../../server/pb_hooks/lib/dates.js');

describe('dates', () => {
  it('todayIST rolls over after 18:30 UTC', () => {
    expect(d.todayIST(Date.UTC(2026, 11, 16, 18, 45))).toBe('2026-12-17');
    expect(d.todayIST(Date.UTC(2026, 11, 16, 18, 15))).toBe('2026-12-16');
  });
  it('addDays crosses month/year and goes negative', () => {
    expect(d.addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(d.addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(d.addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
  it('diffDays is a - b', () => {
    expect(d.diffDays('2026-12-16', '2026-12-12')).toBe(4);
    expect(d.diffDays('2026-12-12', '2026-12-16')).toBe(-4);
    expect(d.diffDays('2026-12-12', '2026-12-12')).toBe(0);
  });
  it('maxDate', () => {
    expect(d.maxDate('2026-12-16', '2026-12-12')).toBe('2026-12-16');
    expect(d.maxDate('2026-12-12', '2026-12-16')).toBe('2026-12-16');
  });
  it('fmt and fmtShort', () => {
    expect(d.fmt('2026-12-05')).toBe('05-Dec-2026');
    expect(d.fmt('2026-01-31')).toBe('31-Jan-2026');
    expect(d.fmtShort('2026-12-05')).toBe('05-Dec');
  });
  it('signedDays', () => {
    expect(d.signedDays(-3)).toBe('−3');
    expect(d.signedDays(4)).toBe('+4');
    expect(d.signedDays(0)).toBe('0');
  });
  it('isMonday', () => {
    expect(d.isMonday('2026-12-21')).toBe(true);
    expect(d.isMonday('2026-12-20')).toBe(false);
  });
  it('throws on invalid input', () => {
    expect(() => d.addDays('2026-13-01', 1)).toThrow(/invalid date/i);
    expect(() => d.fmt('2026-02-30')).toThrow(/invalid date/i);
    expect(() => d.diffDays('nope', '2026-01-01')).toThrow(/invalid date/i);
    expect(() => d.addDays('2026-01-01', 1.5)).toThrow(/integer/i);
    expect(() => d.todayIST(NaN)).toThrow(/invalid/i);
  });
});

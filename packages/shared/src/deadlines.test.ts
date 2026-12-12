import { describe, expect, it } from 'vitest';
import { compareByDeadline, daysUntil, deadlineStatus, sortByDeadline, DEADLINE_SOON_DAYS } from './deadlines.js';

const TODAY = '2026-12-10';
const opening = (deadlineOn: string | null, withdrawnOn: string | null = null) => ({ deadlineOn, withdrawnOn });

describe('daysUntil', () => {
  it('counts whole days, across a month and into the past', () => {
    expect(daysUntil('2026-12-10', TODAY)).toBe(0);
    expect(daysUntil('2027-01-01', TODAY)).toBe(22);
    expect(daysUntil('2026-12-09', TODAY)).toBe(-1);
  });
});

describe('deadlineStatus', () => {
  it('counts the deadline day itself as open', () => {
    expect(deadlineStatus(opening('2026-12-10'), TODAY)).toBe('soon');
    expect(deadlineStatus(opening('2026-12-09'), TODAY)).toBe('expired');
  });

  it(`warns from ${DEADLINE_SOON_DAYS} days before`, () => {
    expect(deadlineStatus(opening('2026-12-13'), TODAY)).toBe('soon');
    expect(deadlineStatus(opening('2026-12-14'), TODAY)).toBe('open');
  });

  it('treats a withdrawn posting as expired whatever its deadline, and knows when it knows nothing', () => {
    expect(deadlineStatus(opening('2027-02-01', '2026-12-08'), TODAY)).toBe('expired');
    expect(deadlineStatus(opening(null, '2026-12-08'), TODAY)).toBe('expired');
    expect(deadlineStatus(opening(null), TODAY)).toBe('none');
  });
});

describe('sortByDeadline', () => {
  it('puts the least time left first, then unknown, then expired', () => {
    const rows = [
      opening('2026-12-01'),
      opening(null),
      opening('2027-01-15'),
      opening('2027-01-15', '2026-12-09'),
      opening('2026-12-11'),
    ];
    expect(sortByDeadline(rows, TODAY)).toEqual([rows[4], rows[2], rows[1], rows[0], rows[3]]);
  });
});

describe('compareByDeadline', () => {
  it('orders two openings the way sortByDeadline does', () => {
    expect(compareByDeadline(opening('2026-12-11'), opening('2027-01-15'), TODAY)).toBeLessThan(0);
    expect(compareByDeadline(opening(null), opening('2027-01-15'), TODAY)).toBeGreaterThan(0);
    expect(compareByDeadline(opening('2027-01-15', '2026-12-09'), opening(null), TODAY)).toBeGreaterThan(0);
    expect(compareByDeadline(opening('2026-12-01'), opening(null, '2026-12-08'), TODAY)).toBe(0);
  });
});

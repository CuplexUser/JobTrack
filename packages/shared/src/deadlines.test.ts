import { describe, expect, it } from 'vitest';
import {
  compareByDeadline,
  daysUntil,
  deadlineFromText,
  deadlineStatus,
  sortByDeadline,
  DEADLINE_SOON_DAYS,
} from './deadlines.js';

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

describe('deadlineFromText', () => {
  it('reads the deadline a note states, however it is written', () => {
    expect(deadlineFromText('Vi intervjuar löpande. Sista ansökningsdag 2026-12-13. Välkommen med din ansökan!')).toBe('2026-12-13');
    expect(deadlineFromText('BRÅTTOM: sista ansökningsdag 2026-11-23. Stockholm')).toBe('2026-11-23');
    expect(deadlineFromText('Löpande urval, sista dag 2027-05-17. Publicerad 2026-11-18.')).toBe('2027-05-17');
    expect(deadlineFromText('Sista ansökningsdag: fredag 13 december 2026')).toBe('2026-12-13');
    expect(deadlineFromText('Välkommen med din ansökan senast den 5:e januari 2027!')).toBe('2027-01-05');
    expect(deadlineFromText('Application deadline: December 13, 2026')).toBe('2026-12-13');
    expect(deadlineFromText('Please apply by 13th of Dec. 2026.')).toBe('2026-12-13');
    expect(deadlineFromText('Sista ansökningsdag 13.12.2026')).toBe('2026-12-13');
  });

  it('takes no date that is not said to be the deadline', () => {
    expect(deadlineFromText('Publicerad 2026-11-18. Tillträde senast 2027-03-01.')).toBeNull();
    expect(deadlineFromText('We work to tight deadlines. Founded 2014-01-01.')).toBeNull();
    expect(deadlineFromText('Sista ansökningsdag. Publicerad 2026-11-18')).toBeNull();
    expect(deadlineFromText(null)).toBeNull();
  });

  it('places a date without a year after the day the posting was saved', () => {
    expect(deadlineFromText('Sista ansökningsdag 31 januari', '2026-12-02')).toBe('2027-01-31');
    expect(deadlineFromText('Sista ansökningsdag 23 november', '2026-11-18')).toBe('2026-11-23');
    // Saved a few days after it closed is still that year, not next.
    expect(deadlineFromText('Sista ansökningsdag 23 november', '2026-11-30')).toBe('2026-11-23');
  });

  it('skips a day that does not exist', () => {
    expect(deadlineFromText('Sista dag 31 juni 2027, deadline 2027-07-01')).toBe('2027-07-01');
  });
});

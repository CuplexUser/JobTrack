/**
 * How long an opening can still be applied to.
 *
 * Two things end it: its deadline passing, or the posting being taken down early
 * (`withdrawnOn`). The deadline day itself still counts as open, since postings close at the
 * end of it.
 */

import { parseDateOnly, todayDateOnly } from './periods.js';

/** An opening with this many days left, or fewer, is worth a warning. */
export const DEADLINE_SOON_DAYS = 3;

export type DeadlineStatus = 'none' | 'open' | 'soon' | 'expired';

export interface Deadline {
  deadlineOn: string | null;
  withdrawnOn: string | null;
}

/** What asking Platsbanken about the saved openings came to. */
export interface DeadlineCheckResult {
  /** Ads that answered. */
  checked: number;
  /** Openings whose deadline changed or was filled in. */
  updated: number;
  /** Openings newly found to be taken down. */
  withdrawn: number;
  /** Openings saved without the ad's text that now have it. */
  described: number;
  /** Ads that could not be read, which says nothing about them. */
  failed: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from today to the deadline: 0 on the day itself, negative once it has passed. */
export function daysUntil(date: string, today: string = todayDateOnly()): number {
  return Math.round((parseDateOnly(date).getTime() - parseDateOnly(today).getTime()) / DAY_MS);
}

export function deadlineStatus(opening: Deadline, today: string = todayDateOnly()): DeadlineStatus {
  if (opening.withdrawnOn !== null) return 'expired';
  if (opening.deadlineOn === null) return 'none';
  const days = daysUntil(opening.deadlineOn, today);
  if (days < 0) return 'expired';
  return days <= DEADLINE_SOON_DAYS ? 'soon' : 'open';
}

/**
 * Least time left first. Openings with no known deadline come after every one that has one,
 * and expired ones last of all, since nothing can be done about them.
 */
export function sortByDeadline<T extends Deadline>(openings: readonly T[], today: string = todayDateOnly()): T[] {
  return [...openings].sort((a, b) => compareByDeadline(a, b, today));
}

/** The order `sortByDeadline` puts openings in, as a comparator (for a sortable table column). */
export function compareByDeadline(a: Deadline, b: Deadline, today: string = todayDateOnly()): number {
  const group = { soon: 0, open: 0, none: 1, expired: 2 } as const;
  const keyA = group[deadlineStatus(a, today)];
  const keyB = group[deadlineStatus(b, today)];
  if (keyA !== keyB || keyA !== 0) return keyA - keyB;
  return a.deadlineOn!.localeCompare(b.deadlineOn!);
}

// ---------------------------------------------------------------- deadlines in text

/** Month names in Swedish and English, with the usual short forms. */
const MONTHS: Record<string, number> = {
  januari: 1, january: 1, jan: 1,
  februari: 2, february: 2, feb: 2,
  mars: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  maj: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  augusti: 8, august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};
// Longest first, so "mars" is not read as "mar" followed by a stray "s".
const MONTH = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|');

/**
 * The words a posting puts in front of its last day to apply. Each is narrow on purpose: a bare
 * "senast" or "no later than" is as often about the start date ("tillträde senast 1 mars") as
 * about applying, so those count only after a word about applying.
 */
const DEADLINE_WORDS = [
  'sista\\s+ans[öo]kningsdag\\w*',
  'sista\\s+ans[öo]kningsdatum\\w*',
  'sista\\s+dag\\w*',
  'ans[öo]kningstiden\\s+(?:l[öo]per|g[åa]r)\\s+ut',
  '(?:ans[öo]k\\w*|s[öo]k)\\b[^\\n\\d.]{0,30}?\\bsenast',
  'application\\s+deadline',
  'deadline',
  'apply\\s+(?:by|before)',
  'applications?\\s+close\\w*',
  'closing\\s+date',
  'last\\s+day\\s+(?:to|for|of)\\s+appl\\w*',
  'appl\\w*[^\\n\\d.]{0,30}?no\\s+later\\s+than',
].join('|');

/** What may stand between those words and the date: "är", "is", ": fredag", but no sentence end. */
const GAP = '(?:(?![.!?](?:\\s|$))[^\\n\\d]){0,30}?';

const DATE = [
  // 2026-12-13, also with a time after it
  '(\\d{4})-(\\d{1,2})-(\\d{1,2})',
  // 13.12.2026
  '(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})',
  // 13 december 2026, 13:e dec., 13th of December, 31 januari
  `(\\d{1,2})(?::?e|:a|st|nd|rd|th)?\\.?\\s+(?:of\\s+)?(${MONTH})\\b\\.?(?:,?\\s+(\\d{4}))?`,
  // December 13, 2026
  `(${MONTH})\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`,
].join('|');

const STATED_DEADLINE = new RegExp(`(?:${DEADLINE_WORDS})${GAP}(?:${DATE})`, 'giu');

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * The year a date written without one falls in: the first time that day comes round from a
 * couple of weeks before `reference`, since a posting is saved before it closes, not long after.
 */
function inferYear(month: number, day: number, reference: string): number {
  const ref = parseDateOnly(reference);
  const year = ref.getUTCFullYear();
  const earliest = ref.getTime() - 14 * DAY_MS;
  return Date.UTC(year, month - 1, day) >= earliest ? year : year + 1;
}

/**
 * The last day to apply, when a posting's text states it: "Sista ansökningsdag 2026-12-13",
 * "Ansök senast den 5 januari", "Application deadline: December 13, 2026".
 *
 * A date counts only right after words that say it is the deadline, so the day a posting was
 * published or a start date is never taken for it. A date without a year is placed after
 * `reference`, the day the posting was saved, or today.
 */
export function deadlineFromText(text: string | null | undefined, reference: string = todayDateOnly()): string | null {
  if (!text) return null;
  for (const match of text.matchAll(STATED_DEADLINE)) {
    const g = match.slice(1);
    let year: number | null;
    let month: number;
    let day: number;
    if (g[0]) [year, month, day] = [Number(g[0]), Number(g[1]), Number(g[2])];
    else if (g[3]) [year, month, day] = [Number(g[5]), Number(g[4]), Number(g[3])];
    else if (g[6]) [year, month, day] = [g[8] ? Number(g[8]) : null, MONTHS[g[7]!.toLowerCase()]!, Number(g[6])];
    else [year, month, day] = [g[11] ? Number(g[11]) : null, MONTHS[g[9]!.toLowerCase()]!, Number(g[10])];

    const date = `${year ?? inferYear(month, day, reference)}-${pad(month)}-${pad(day)}`;
    try {
      parseDateOnly(date);
      return date;
    } catch {
      // "31 juni" and the like: not a day, so not the deadline either. Keep looking.
    }
  }
  return null;
}

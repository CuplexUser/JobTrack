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

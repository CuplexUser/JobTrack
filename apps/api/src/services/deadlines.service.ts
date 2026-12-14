/**
 * Finding out how long the saved openings are still open.
 *
 * A posting captured now carries its deadline along, but one saved earlier or by hand does
 * not, and any ad can be extended or withdrawn after it was saved. So, on the user's request,
 * every active opening without a deadline has its saved text read for one, and every one that
 * links to a Platsbanken ad is looked up again.
 */

import {
  deadlineFromText,
  formatDateOnly,
  parseDateOnly,
  platsbankenAdId,
  platsbankenDeadline,
  todayDateOnly,
  type DeadlineCheckResult,
} from '@jobtrack/shared';
import type { Repos } from '../db/repos.js';
import type { JobOpeningRow } from '../db/schema.js';
import { lookUpPlatsbankenAd, type PlatsbankenLookup } from './platsbanken.js';

/** Enough to make a long list quick, few enough to be polite to a public API. */
const AT_ONCE = 5;

/** The app setting that records the one-time read of deadlines from older openings' notes. */
const NOTES_READ_KEY = 'deadlinesReadFromNotes';

/** The deadline an opening's notes state, when it has none of its own. */
function notedDeadline(opening: JobOpeningRow): Date | null {
  if (opening.deadlineOn) return null;
  const stated = deadlineFromText(opening.notes, formatDateOnly(opening.savedOn));
  return stated ? parseDateOnly(stated) : null;
}

/** Fill in every missing deadline the notes state. Returns the openings as they are now. */
async function fillFromNotes(
  repos: Repos,
  openings: JobOpeningRow[],
): Promise<{ openings: JobOpeningRow[]; filled: Set<string> }> {
  const filled = new Set<string>();
  const now: JobOpeningRow[] = [];
  for (const opening of openings) {
    const deadlineOn = notedDeadline(opening);
    if (deadlineOn) {
      await repos.jobOpenings.update(opening.id, { deadlineOn } as never);
      filled.add(opening.id);
    }
    now.push(deadlineOn ? { ...opening, deadlineOn } : opening);
  }
  return { openings: now, filled };
}

/**
 * Read the deadlines out of the notes of openings saved before deadlines were kept, once.
 *
 * Once only, so a deadline the user cleared on purpose stays cleared; after this, new and edited
 * notes are read as they are saved, and Check deadlines reads them again on request.
 */
export async function readDeadlinesFromNotesOnce(repos: Repos): Promise<number> {
  if (await repos.appSettings.findOne({ where: { settingKey: NOTES_READ_KEY } })) return 0;
  const { filled } = await fillFromNotes(repos, await repos.jobOpenings.findMany({}));
  // The API and the MCP server may both get here at startup; the second one's insert fails on the
  // unique key, and the deadlines it filled in are the same ones.
  try {
    await repos.appSettings.create({ settingKey: NOTES_READ_KEY, value: { on: todayDateOnly() } });
  } catch {
    // Already recorded by the other process.
  }
  return filled.size;
}

/**
 * Check every active opening.
 *
 * A deadline the notes state fills in a missing one. What a Platsbanken ad says wins over
 * both, since deadlines get extended. An ad that states no deadline leaves a stored one alone,
 * and one that could not be read changes nothing.
 */
export async function checkDeadlines(repos: Repos): Promise<DeadlineCheckResult> {
  const { openings: active, filled: updated } = await fillFromNotes(
    repos,
    await repos.jobOpenings.findMany({ where: { archived: false } }),
  );

  const ads = active.flatMap((opening) => {
    const adId = opening.jobUrl ? platsbankenAdId(opening.jobUrl) : null;
    return adId ? [{ opening, adId }] : [];
  });
  const today = parseDateOnly(todayDateOnly());
  const result: DeadlineCheckResult = { checked: 0, updated: 0, withdrawn: 0, failed: 0 };

  for (let start = 0; start < ads.length; start += AT_ONCE) {
    const batch = ads.slice(start, start + AT_ONCE);
    const lookups: PlatsbankenLookup[] = await Promise.all(batch.map(({ adId }) => lookUpPlatsbankenAd(adId)));

    for (const [index, lookup] of lookups.entries()) {
      const { opening } = batch[index]!;
      if (lookup.kind === 'unavailable') {
        result.failed += 1;
        continue;
      }
      result.checked += 1;

      if (lookup.kind === 'gone') {
        if (opening.withdrawnOn) continue;
        await repos.jobOpenings.update(opening.id, { withdrawnOn: today } as never);
        result.withdrawn += 1;
        continue;
      }

      const stated = platsbankenDeadline(lookup.ad);
      const deadlineOn = stated ? parseDateOnly(stated) : opening.deadlineOn;
      if (opening.withdrawnOn || deadlineOn?.getTime() !== opening.deadlineOn?.getTime()) {
        await repos.jobOpenings.update(opening.id, { deadlineOn, withdrawnOn: null } as never);
        updated.add(opening.id);
      }
    }

    // The API is down: waiting out the timeout for every remaining ad helps nobody.
    if (lookups.every((lookup) => lookup.kind === 'unavailable')) {
      result.failed += ads.length - start - batch.length;
      break;
    }
  }

  result.updated = updated.size;
  return result;
}

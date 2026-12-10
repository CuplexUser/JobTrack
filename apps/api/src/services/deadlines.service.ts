/**
 * Asking Platsbanken how long the saved openings are still open.
 *
 * A posting captured now carries its deadline along, but one saved earlier or by hand does
 * not, and any ad can be extended or withdrawn after it was saved. So the active openings
 * that link to an ad are looked up again, on the user's request.
 */

import {
  parseDateOnly,
  platsbankenAdId,
  platsbankenDeadline,
  todayDateOnly,
  type DeadlineCheckResult,
} from '@jobtrack/shared';
import type { Repos } from '../db/repos.js';
import { lookUpPlatsbankenAd, type PlatsbankenLookup } from './platsbanken.js';

/** Enough to make a long list quick, few enough to be polite to a public API. */
const AT_ONCE = 5;

/**
 * Look up every active opening that links to a Platsbanken ad.
 *
 * What the ad says wins over what is stored, since deadlines get extended. An ad that states
 * no deadline leaves a stored one alone, and one that could not be read changes nothing.
 */
export async function checkDeadlines(repos: Repos): Promise<DeadlineCheckResult> {
  const active = await repos.jobOpenings.findMany({ where: { archived: false } });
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
        result.updated += 1;
      }
    }

    // The API is down: waiting out the timeout for every remaining ad helps nobody.
    if (lookups.every((lookup) => lookup.kind === 'unavailable')) {
      result.failed += ads.length - start - batch.length;
      break;
    }
  }

  return result;
}

/**
 * Reading an ad from Arbetsförmedlingen's Jobsearch API: public, unauthenticated, and the
 * only place Platsbanken's own content can be read from, since the site renders it
 * client-side.
 *
 * The three answers are kept apart because they mean different things to a caller: an ad that
 * is gone has been withdrawn or has expired, while one that could not be read says nothing.
 */

import type { PlatsbankenAd } from '@jobtrack/shared';

const TIMEOUT_MS = 10_000;

export type PlatsbankenLookup =
  | { kind: 'found'; ad: PlatsbankenAd }
  | { kind: 'gone' }
  | { kind: 'unavailable' };

export async function lookUpPlatsbankenAd(id: string): Promise<PlatsbankenLookup> {
  try {
    const response = await fetch(`https://jobsearch.api.jobtechdev.se/ad/${id}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json' },
    });
    if (response.ok) {
      const ad = (await response.json()) as PlatsbankenAd;
      return ad.removed === true ? { kind: 'gone' } : { kind: 'found', ad };
    }
    // A 404 counts only when the API itself says the ad is missing. One from a moved endpoint
    // or a proxy would otherwise mark every saved ad as withdrawn.
    if (response.status === 404) {
      const body = (await response.json()) as { message?: unknown };
      if (typeof body.message === 'string' && /ad not found/i.test(body.message)) return { kind: 'gone' };
    }
    return { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

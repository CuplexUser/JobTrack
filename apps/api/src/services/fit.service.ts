/**
 * Openings ranked by how well they fit the user's profile, and postings scored before they
 * are saved.
 *
 * The scoring itself is the pure `scoreFit` in `@jobtrack/shared`; this module fetches the
 * profile and weights, asks the search index how close each posting reads to the profile
 * summary, and sorts. Without a profile every fit is null and a list keeps its usual
 * newest-first order.
 *
 * A saved opening's score is cached in the `fit_scores` table rather than recomputed on
 * every read — see `scoreOpenings` below for why that isn't just an optimization. Scoring a
 * posting that isn't saved (`scorePostings`/`rankPostings`, used before anything is stored)
 * has no row to cache into and stays a live computation.
 */

import {
  hasFitCriteria,
  postingText,
  scoreFit,
  sortByDeadline,
  type FitPosting,
  type FitProfile,
  type FitReason,
  type FitResult,
  type FitWeights,
  type JobOpeningView,
  type OpeningFilter,
  type PostingToScore,
  type RankedOpening,
} from '@jobtrack/shared';
import type { Repos } from '../db/repos.js';
import type { SearchIndex } from '../search/index.js';
import { hashText } from '../lib/hash.js';
import { getOpening, listOpenings } from './openings.service.js';
import { getFitWeights, getProfile } from './settings.service.js';

type SimilaritySource = Pick<SearchIndex, 'similarityBetween' | 'embedderReady'> | null;

/** A posting to score, saved or not. The company only feeds the summary comparison. */
export interface ScorablePosting extends FitPosting {
  companyName: string | null;
}

/**
 * The dates an opening closes on are left out: they do not affect the score, and what is in
 * here is hashed by `fitFingerprinter`, so a new deadline would make a good score look stale.
 */
function toScorable({ deadlineOn: _deadlineOn, withdrawnOn: _withdrawnOn, ...opening }: JobOpeningView): ScorablePosting {
  return { ...opening, companyName: opening.company.name };
}

/** What a posting says about itself, as compared with the profile summary. */
function comparedText(posting: ScorablePosting): string {
  return [posting.jobTitle, posting.companyName, postingText(posting)].filter(Boolean).join('. ');
}

/** How close each posting reads to the profile summary; null without one, or without the model. */
async function similaritiesTo(
  profile: FitProfile,
  search: SimilaritySource,
  postings: readonly ScorablePosting[],
): Promise<(number | null)[]> {
  const compared =
    profile.summary && search && postings.length > 0
      ? await search.similarityBetween(profile.summary, postings.map(comparedText))
      : null;
  return postings.map((_, index) => compared?.[index] ?? null);
}

/**
 * Fit for postings that may not be saved anywhere, such as ones an assistant found and is
 * deciding whether to suggest. Results line up with the input; all null without a profile.
 */
export async function scorePostings(
  repos: Repos,
  search: SimilaritySource,
  postings: readonly ScorablePosting[],
): Promise<(FitResult | null)[]> {
  const [profile, weights] = await Promise.all([getProfile(repos), getFitWeights(repos)]);
  if (!hasFitCriteria(profile)) return postings.map(() => null);
  const similarities = await similaritiesTo(profile, search, postings);
  return postings.map((posting, index) => scoreFit(profile, posting, similarities[index]!, weights));
}

/**
 * Raised whenever the same opening, profile and weights would score differently than before,
 * so scores stored by an earlier release are replaced. 2: the multilingual model, ads compared
 * by passage, and the points behind each reason.
 */
const SCORING_VERSION = 2;

/**
 * Everything that decided a stored fit score, so a cached row can be trusted without
 * recomputing it: the opening's own fields, the profile, and the weights. Any of those
 * changing invalidates whatever it produced — the same "recompute only what changed" idea
 * `search/index.ts`'s `textHash` uses for embeddings.
 *
 * Returned as a function of the posting so the profile, which a whole list shares and which
 * can hold a CV, is hashed once rather than once per opening.
 */
function fitFingerprinter(profile: FitProfile, weights: FitWeights): (posting: ScorablePosting) => string {
  const criteria = hashText(JSON.stringify([SCORING_VERSION, profile, weights]));
  return (posting) => `${criteria}:${hashText(JSON.stringify(posting))}`;
}

interface StaleOpening {
  index: number;
  opening: JobOpeningView;
  fingerprint: string;
}

/**
 * The stored scores that still hold, lined up with `openings`, and the openings that need a new one.
 *
 * A row scored without the summary comparison is stale once the model is ready, but only when
 * there is a summary to compare: without one, scoring again would give the same row forever.
 */
async function readStoredScores(
  repos: Repos,
  search: SimilaritySource,
  profile: FitProfile,
  weights: FitWeights,
  openings: readonly JobOpeningView[],
) {
  const stored = await repos.fitScores.findMany({
    where: [{ field: 'openingId', op: 'in', value: openings.map((o) => o.id) }],
  });
  const storedByOpeningId = new Map(stored.map((row) => [row.openingId, row]));
  const canCompare = Boolean(profile.summary?.trim()) && (search?.embedderReady ?? false);
  const fingerprintOf = fitFingerprinter(profile, weights);

  const results: (FitResult | null)[] = Array.from({ length: openings.length }, () => null);
  const stale: StaleOpening[] = [];
  openings.forEach((opening, index) => {
    const fingerprint = fingerprintOf(toScorable(opening));
    const row = storedByOpeningId.get(opening.id);
    const outgrown = row?.semanticUsed === false && canCompare;
    if (row && row.fingerprint === fingerprint && !outgrown) {
      results[index] = { score: row.score, reasons: row.reasons as FitReason[], semanticUsed: row.semanticUsed };
    } else {
      stale.push({ index, opening, fingerprint });
    }
  });
  return { storedByOpeningId, results, stale };
}

/**
 * Fit for saved openings, read from `fit_scores` when the stored row is still good for the
 * current profile, weights and opening, computed and persisted otherwise.
 *
 * This is what keeps a score identical wherever an opening is read. The web app and the MCP
 * server run as separate processes, each with its own in-memory search index and embedding
 * model (`search/index.ts`'s header explains why), so a score computed live on every read
 * could disagree between the two: whichever process's model happened to be loaded at request
 * time decides whether the semantic comparison counts, and that isn't the same moment in both
 * processes. Reading a stored value sidesteps the whole race — whichever process last wrote
 * it is what every reader sees, until the opening, the profile or the weights actually change.
 *
 * A row whose `semanticUsed` is false is also treated as stale once the embedder becomes
 * ready, even if nothing else changed, so a score computed keyword-only during a cold start
 * gets upgraded the next time anyone reads it rather than staying keyword-only forever.
 */
async function scoreOpenings(
  repos: Repos,
  search: SimilaritySource,
  profile: FitProfile,
  weights: FitWeights,
  openings: readonly JobOpeningView[],
): Promise<(FitResult | null)[]> {
  if (!hasFitCriteria(profile) || openings.length === 0) return openings.map(() => null);

  const { storedByOpeningId, results, stale } = await readStoredScores(repos, search, profile, weights, openings);

  if (stale.length > 0) {
    const similarityKeyOf = (opening: JobOpeningView) =>
      hashText(JSON.stringify([SCORING_VERSION, profile.summary, comparedText(toScorable(opening))]));
    const keys = stale.map(({ opening }) => similarityKeyOf(opening));
    const similarities = stale.map(({ opening }, i) => {
      const row = storedByOpeningId.get(opening.id);
      return row?.similarityKey === keys[i] ? (row?.similarity ?? null) : null;
    });
    const unknown = stale.flatMap(({ opening }, i) => (similarities[i] === null ? [{ i, opening }] : []));
    const compared = await similaritiesTo(profile, search, unknown.map(({ opening }) => toScorable(opening)));
    unknown.forEach(({ i }, at) => (similarities[i] = compared[at]!));

    await Promise.all(
      stale.map(async ({ index, opening, fingerprint }, i) => {
        const similarity = similarities[i]!;
        // Never null: whether there is a profile to score against was settled above.
        const fit = scoreFit(profile, toScorable(opening), similarity, weights)!;
        results[index] = fit;
        const existing = storedByOpeningId.get(opening.id);
        const payload = {
          openingId: opening.id,
          score: fit.score,
          reasons: fit.reasons,
          semanticUsed: fit.semanticUsed,
          fingerprint,
          similarity,
          similarityKey: similarity === null ? null : keys[i]!,
        };
        if (existing) {
          await repos.fitScores.update(existing.id, payload as never);
        } else {
          try {
            await repos.fitScores.create(payload as never);
          } catch {
            // Lost a race with another process caching this same opening's score first — its
            // value is as valid as the one just computed, so there is nothing to reconcile.
          }
        }
      }),
    );
  }

  return results;
}

/** One opening with its fit alongside, for the single-record reads and writes. */
export async function fitOpening(
  repos: Repos,
  search: SimilaritySource,
  opening: JobOpeningView,
): Promise<RankedOpening> {
  const [profile, weights] = await Promise.all([getProfile(repos), getFitWeights(repos)]);
  const [fit] = await scoreOpenings(repos, search, profile, weights, [opening]);
  return { ...opening, fit: fit ?? null };
}

/**
 * Bring the stored scores of the active openings up to date, so the Openings page finds them
 * ready. Returns how many were scored; nothing to do costs one read of the openings.
 *
 * One opening at a time, each saved as it is done: comparing an ad with the summary blocks the
 * process while it runs. `pause` is called after each with how long it took, and stops the run
 * by returning false. Every opening is scored against the profile as it is at that moment.
 */
export async function refreshFitScores(
  repos: Repos,
  search: SimilaritySource,
  pause: (tookMs: number) => Promise<boolean> = async () => true,
): Promise<number> {
  const [openings, profile, weights] = await Promise.all([listOpenings(repos), getProfile(repos), getFitWeights(repos)]);
  if (!hasFitCriteria(profile) || openings.length === 0) return 0;
  const { stale } = await readStoredScores(repos, search, profile, weights, openings);

  let scored = 0;
  for (const { opening: { id } } of stale) {
    const startedAt = performance.now();
    // Read again: it may have been edited or deleted since the list was made.
    const opening = await getOpening(repos, id);
    if (opening) {
      await fitOpening(repos, search, opening);
      scored += 1;
    }
    if (!(await pause(performance.now() - startedAt))) break;
  }
  return scored;
}

export interface ScoredPosting {
  /** Where the posting sat in the request, since the results come back reordered. */
  index: number;
  companyName: string | null;
  jobTitle: string;
  fit: FitResult | null;
}

export interface PostingScores {
  /** False when there is no profile to score against; every fit is then null. */
  hasProfile: boolean;
  /**
   * Whether the posting text was compared to the profile summary. False without a summary,
   * or while the model is loading, and the scores then rest on the rules alone.
   */
  summaryCompared: boolean;
  /** Best first; equal scores keep the order they were sent in. */
  postings: ScoredPosting[];
}

/** Postings that are not saved, scored and ranked best first. Nothing is stored. */
export async function rankPostings(
  repos: Repos,
  search: SimilaritySource,
  postings: readonly PostingToScore[],
): Promise<PostingScores> {
  const fits = await scorePostings(repos, search, postings);
  const scored = postings.map((posting, index) => ({
    index,
    companyName: posting.companyName,
    jobTitle: posting.jobTitle,
    fit: fits[index] ?? null,
  }));
  scored.sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1));
  return {
    hasProfile: fits.some((fit) => fit !== null),
    summaryCompared: fits.some((fit) => fit?.semanticUsed === true),
    postings: scored,
  };
}

export async function rankOpenings(
  repos: Repos,
  search: SimilaritySource,
  filter: Partial<OpeningFilter> = {},
): Promise<RankedOpening[]> {
  const [openings, profile, weights] = await Promise.all([
    listOpenings(repos, filter),
    getProfile(repos),
    getFitWeights(repos),
  ]);
  const fits = await scoreOpenings(repos, search, profile, weights, openings);

  let ranked: RankedOpening[] = openings.map((opening, index) => ({ ...opening, fit: fits[index] ?? null }));
  if (filter.sort === 'deadline') ranked = sortByDeadline(ranked);

  if (!hasFitCriteria(profile)) return ranked;
  if (filter.minFit !== undefined) {
    ranked = ranked.filter((opening) => (opening.fit?.score ?? 0) >= filter.minFit!);
  }
  if (filter.sort === 'fit') {
    // Stable, so openings with the same score keep their newest-first order.
    ranked.sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1));
  }
  return ranked;
}

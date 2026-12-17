/**
 * How well a posting fits what the user is looking for.
 *
 * Deliberately a transparent sum of named parts rather than a single opaque number: every
 * point a posting earns or loses comes with a reason the UI can show ("hybrid, as you want",
 * "salary tops out below your floor"), so a surprising rank can be understood and the
 * profile corrected. A score nobody can explain is a score nobody trusts.
 *
 * Only what the profile actually specifies counts. A profile with no preferred locations
 * neither rewards nor penalizes any location, and the score is a share of the points the
 * profile made available, so a sparse profile still produces a spread from 0 to 100.
 *
 * Pure and browser-safe. The semantic part (how close the posting reads to the user's own
 * summary) needs embeddings, so the API computes it and passes it in; without it the other
 * parts still rank, which is what happens while the model is loading.
 */

import { locationKey, titleKey } from './normalize.js';
import { diceCoefficient } from './similarity.js';
import type { FitWeights } from './schemas.js';
import type { JobOpeningView, WorkMode } from './types.js';

export interface FitProfile {
  summary: string | null;
  targetTitles: readonly string[];
  /** Preferred locations in priority levels, best first; see `locationTierSchema`. */
  locationTiers: readonly { places: readonly string[]; share: number }[];
  workModes: readonly WorkMode[];
  salaryFloor: number | null;
  salaryCurrency: string | null;
  includeKeywords: readonly string[];
  excludeKeywords: readonly string[];
}

export interface FitPosting {
  jobTitle: string;
  location: string | null;
  workMode: WorkMode;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  /** The ad itself. */
  description: string | null;
  /** Read only when there is no `description`; see `postingText`. */
  notes?: string | null;
}

/**
 * The text a posting is judged by: the ad, or the notes when no ad was saved.
 *
 * Never both. Notes are commentary, and "no PHP, good" or "asks for PHP, which you avoid"
 * would count as the posting itself mentioning PHP. They still stand in for a missing ad,
 * because openings saved before the two were separate fields keep the ad in their notes.
 */
export function postingText(posting: Pick<FitPosting, 'description' | 'notes'>): string | null {
  return posting.description ?? posting.notes ?? null;
}

export type FitFactor = 'title' | 'location' | 'workMode' | 'salary' | 'keywords' | 'excluded' | 'summary';

export interface FitReason {
  factor: FitFactor;
  /** Whether this part helped or hurt. `neutral` when the posting did not say. */
  effect: 'plus' | 'minus' | 'neutral';
  /** Pre-formatted English text — used as-is by apps/mcp, apps/api and apps/tray. */
  label: string;
  /** Translation key `apps/web` looks up instead of `label`, to localize this reason. */
  i18nKey: string;
  i18nParams?: Record<string, string | number>;
  /** Points this part earned, and how many it could have. The score is the share earned. */
  points: number;
  /** 0 for an excluded keyword, which is taken off the finished score instead. */
  possible: number;
}

export interface FitResult {
  /** 0 to 100. */
  score: number;
  reasons: FitReason[];
  /** False when the summary comparison was unavailable, so the score rests on the rules alone. */
  semanticUsed: boolean;
}

/**
 * The weights `scoreFit` falls back to when none are given — same values `fitWeightsSchema`
 * (schemas.ts) defaults to, so an unset profile setting and an explicit call from a test or
 * `scorePostings` mean the same thing. The default model puts an ad from another field around
 * 0.25 to 0.4 cosine similarity and one that matches a CV's field around 0.5 to 0.6, which is what
 * `semanticFloor`/`semanticCeiling` are stretched across.
 */
export const DEFAULT_FIT_WEIGHTS: FitWeights = {
  title: 30,
  summary: 25,
  location: 15,
  workMode: 10,
  salary: 10,
  keywords: 10,
  excludedPenalty: 40,
  semanticFloor: 0.2,
  semanticCeiling: 0.55,
};

const WORK_MODE_WORDS: Record<WorkMode, string> = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'on-site',
  unspecified: 'unspecified',
};

/** True when the profile gives the scorer anything to go on. */
export function hasFitCriteria(profile: FitProfile): boolean {
  return (
    Boolean(profile.summary?.trim()) ||
    profile.targetTitles.length > 0 ||
    profile.locationTiers.some((tier) => tier.places.length > 0) ||
    profile.workModes.length > 0 ||
    profile.salaryFloor !== null ||
    profile.includeKeywords.length > 0 ||
    profile.excludeKeywords.length > 0
  );
}

/**
 * How closely a title matches one the user is after: Dice similarity, or full marks when
 * every word of the target appears in the title, so "Senior Backend Engineer, Payments"
 * matches a target of "Backend Engineer" as well as it should.
 */
export function titleMatch(title: string, target: string): number {
  const titleWords = titleKey(title);
  const targetWords = titleKey(target);
  if (!titleWords || !targetWords) return 0;
  const words = new Set(titleWords.split(' '));
  if (targetWords.split(' ').every((word) => words.has(word))) return 1;
  return diceCoefficient(titleWords, targetWords);
}

/** Whole-word, case- and accent-insensitive: "Go" should not match "Google". */
function containsKeyword(text: string, keyword: string): boolean {
  const needle = titleKey(keyword);
  if (!needle) return false;
  return ` ${titleKey(text)} `.includes(` ${needle} `);
}

export function scoreFit(
  profile: FitProfile,
  posting: FitPosting,
  semanticSimilarity: number | null = null,
  weights: FitWeights = DEFAULT_FIT_WEIGHTS,
): FitResult | null {
  if (!hasFitCriteria(profile)) return null;

  const reasons: FitReason[] = [];
  const add = (possible: number, points: number, reason: Omit<FitReason, 'points' | 'possible'>) =>
    void reasons.push({ ...reason, points, possible });
  const text = [posting.jobTitle, postingText(posting)].filter(Boolean).join(' ');

  if (profile.targetTitles.length > 0) {
    const best = Math.max(...profile.targetTitles.map((target) => titleMatch(posting.jobTitle, target)));
    const bestTarget = profile.targetTitles.find((target) => titleMatch(posting.jobTitle, target) === best)!;
    if (best >= 0.75) {
      add(weights.title, weights.title * best, {
        factor: 'title',
        effect: 'plus',
        label: `Title matches "${bestTarget}"`,
        i18nKey: 'title.matches',
        i18nParams: { target: bestTarget },
      });
    } else if (best >= 0.5) {
      add(weights.title, weights.title * best * 0.6, {
        factor: 'title',
        effect: 'plus',
        label: `Title is close to "${bestTarget}"`,
        i18nKey: 'title.close',
        i18nParams: { target: bestTarget },
      });
    } else {
      add(weights.title, 0, {
        factor: 'title',
        effect: 'minus',
        label: 'Title is not one you are looking for',
        i18nKey: 'title.mismatch',
      });
    }
  }

  if (profile.summary?.trim() && semanticSimilarity !== null) {
    const share = Math.min(
      1,
      Math.max(0, (semanticSimilarity - weights.semanticFloor) / (weights.semanticCeiling - weights.semanticFloor)),
    );
    const points = weights.summary * share;
    if (share >= 0.6) {
      add(weights.summary, points, { factor: 'summary', effect: 'plus', label: 'Reads close to your profile', i18nKey: 'summary.close' });
    } else if (share <= 0.2) {
      add(weights.summary, points, { factor: 'summary', effect: 'minus', label: 'Reads far from your profile', i18nKey: 'summary.far' });
    } else {
      add(weights.summary, points, { factor: 'summary', effect: 'neutral', label: 'Reads partly like your profile', i18nKey: 'summary.partly' });
    }
  }

  if (profile.locationTiers.some((tier) => tier.places.length > 0)) {
    const where = posting.location ? locationKey(posting.location) : '';
    // The best level the posting is in wins; a level only scales the location weight, so
    // priorities never reach into the rest of the score.
    const tierIndex = where ? profile.locationTiers.findIndex((tier) => tier.places.some((place) => where.includes(locationKey(place)))) : -1;
    const tier = tierIndex >= 0 ? profile.locationTiers[tierIndex]! : null;
    const matched = tier?.places.find((place) => where.includes(locationKey(place)));
    // A remote role is in every location the user is willing to work remotely from, so it
    // must never score worse for also naming a lower-priority city.
    const remoteOk = posting.workMode === 'remote' && profile.workModes.includes('remote');
    if (tier && matched && !(remoteOk && tier.share < 100)) {
      add(
        weights.location,
        (weights.location * tier.share) / 100,
        tier.share === 100
          ? { factor: 'location', effect: 'plus', label: `In ${matched}`, i18nKey: 'location.matched', i18nParams: { place: matched } }
          : {
              factor: 'location',
              effect: tier.share > 0 ? 'plus' : 'neutral',
              label: `In ${matched}, priority ${tierIndex + 1} (${tier.share}%)`,
              i18nKey: 'location.matchedTier',
              i18nParams: { place: matched, tier: tierIndex + 1, share: tier.share },
            },
      );
    } else if (remoteOk) {
      add(weights.location, weights.location, { factor: 'location', effect: 'plus', label: 'Remote, so location does not matter', i18nKey: 'location.remote' });
    } else if (!posting.location) {
      add(weights.location, weights.location / 2, { factor: 'location', effect: 'neutral', label: 'Location not stated', i18nKey: 'location.notStated' });
    } else {
      add(weights.location, 0, {
        factor: 'location',
        effect: 'minus',
        label: `In ${posting.location}, not a place you listed`,
        i18nKey: 'location.mismatch',
        i18nParams: { location: posting.location },
      });
    }
  }

  if (profile.workModes.length > 0) {
    if (posting.workMode === 'unspecified') {
      add(weights.workMode, weights.workMode / 2, { factor: 'workMode', effect: 'neutral', label: 'Work mode not stated', i18nKey: 'workMode.notStated' });
    } else if (profile.workModes.includes(posting.workMode)) {
      const mode = capitalize(WORK_MODE_WORDS[posting.workMode]);
      add(weights.workMode, weights.workMode, { factor: 'workMode', effect: 'plus', label: `${mode}, as you want`, i18nKey: 'workMode.matched', i18nParams: { mode } });
    } else {
      const mode = capitalize(WORK_MODE_WORDS[posting.workMode]);
      add(weights.workMode, 0, { factor: 'workMode', effect: 'minus', label: `${mode}, which you did not pick`, i18nKey: 'workMode.mismatch', i18nParams: { mode } });
    }
  }

  if (profile.salaryFloor !== null) {
    const comparable =
      !profile.salaryCurrency ||
      !posting.salaryCurrency ||
      profile.salaryCurrency.toUpperCase() === posting.salaryCurrency.toUpperCase();
    const top = posting.salaryMax ?? posting.salaryMin;
    if (top === null || !comparable) {
      add(
        weights.salary,
        weights.salary / 2,
        top === null
          ? { factor: 'salary', effect: 'neutral', label: 'Salary not stated', i18nKey: 'salary.notStated' }
          : {
              factor: 'salary',
              effect: 'neutral',
              label: `Salary is in ${posting.salaryCurrency}, not ${profile.salaryCurrency}`,
              i18nKey: 'salary.currencyMismatch',
              i18nParams: { postingCurrency: posting.salaryCurrency!, profileCurrency: profile.salaryCurrency! },
            },
      );
    } else if (top < profile.salaryFloor) {
      add(weights.salary, 0, { factor: 'salary', effect: 'minus', label: 'Salary tops out below your floor', i18nKey: 'salary.belowFloor' });
    } else {
      add(weights.salary, weights.salary, { factor: 'salary', effect: 'plus', label: 'Salary reaches your floor', i18nKey: 'salary.reachesFloor' });
    }
  }

  if (profile.includeKeywords.length > 0) {
    const hits = profile.includeKeywords.filter((keyword) => containsKeyword(text, keyword));
    const points = weights.keywords * Math.min(1, hits.length / Math.min(3, profile.includeKeywords.length));
    if (hits.length > 0) {
      add(weights.keywords, points, {
        factor: 'keywords',
        effect: 'plus',
        label: `Mentions ${hits.join(', ')}`,
        i18nKey: 'keywords.mentions',
        i18nParams: { keywords: hits.join(', ') },
      });
    } else {
      add(weights.keywords, 0, {
        factor: 'keywords',
        effect: 'minus',
        label: 'Mentions none of your wanted keywords',
        i18nKey: 'keywords.none',
      });
    }
  }

  const { earned, possible } = fitPoints(reasons);
  let score = possible > 0 ? (earned / possible) * 100 : 50;

  const excluded = profile.excludeKeywords.filter((keyword) => containsKeyword(text, keyword));
  if (excluded.length > 0) {
    const penalty = weights.excludedPenalty * excluded.length;
    score -= penalty;
    reasons.unshift({
      factor: 'excluded',
      effect: 'minus',
      label: `Mentions ${excluded.join(', ')}, which you want to avoid`,
      i18nKey: 'excluded.mentions',
      i18nParams: { keywords: excluded.join(', ') },
      points: -penalty,
      possible: 0,
    });
  }

  return {
    score: Math.round(Math.min(100, Math.max(0, score))),
    reasons,
    semanticUsed: semanticSimilarity !== null,
  };
}

/** What the parts earned together, out of what they could have; excluded keywords aside. */
export function fitPoints(reasons: readonly Pick<FitReason, 'points' | 'possible'>[]): {
  earned: number;
  possible: number;
} {
  const counted = reasons.filter((reason) => reason.possible > 0);
  return {
    earned: counted.reduce((sum, reason) => sum + reason.points, 0),
    possible: counted.reduce((sum, reason) => sum + reason.possible, 0),
  };
}

/**
 * The weights that count against a profile: a part the profile says nothing about is left
 * out of the score altogether, so its points are not up for grabs.
 */
export function usedWeights(profile: FitProfile): Record<Exclude<FitFactor, 'excluded'>, boolean> {
  return {
    title: profile.targetTitles.length > 0,
    summary: Boolean(profile.summary?.trim()),
    location: profile.locationTiers.some((tier) => tier.places.length > 0),
    workMode: profile.workModes.length > 0,
    salary: profile.salaryFloor !== null,
    keywords: profile.includeKeywords.length > 0,
  };
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** An opening with its fit against the profile, or null when there is no profile to score against. */
export interface RankedOpening extends JobOpeningView {
  fit: FitResult | null;
}

/**
 * A row of the openings list. `hasCoverLetter` is added after fit is computed rather than
 * carried on `JobOpeningView`: the fit fingerprint hashes the whole opening, and saving a
 * letter must not make every stored score look stale.
 */
export interface OpeningListItem extends RankedOpening {
  hasCoverLetter: boolean;
}

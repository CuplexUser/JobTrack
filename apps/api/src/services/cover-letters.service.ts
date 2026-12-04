/**
 * Cover letters — one per opening or application, ready to paste when applying.
 *
 * The letter is written by an assistant over MCP (or by hand in the web app) while the
 * posting is still a saved opening, so everything is ready by the time the user applies.
 * Converting the opening moves the letter to the application it became (`retargetCoverLetter`,
 * called from `convertOpening`), so the record of what was sent stays with the application.
 *
 * "One per target" is enforced here rather than by a unique index: repolayer's `unique` covers
 * a single column, and the identity of a letter is the pair (`targetType`, `targetId`).
 */

import type { CoverLetter, CoverLetterTarget } from '@jobtrack/shared';
import type { Repos } from '../db/repos.js';
import { toCoverLetter } from '../db/mappers.js';

async function targetExists(repos: Repos, targetType: CoverLetterTarget, targetId: string): Promise<boolean> {
  const row =
    targetType === 'opening'
      ? await repos.jobOpenings.findById(targetId)
      : await repos.applications.findById(targetId);
  return row !== null && row !== undefined;
}

/** The letter for this opening or application, or null when none has been written. */
export async function getCoverLetter(
  repos: Repos,
  targetType: CoverLetterTarget,
  targetId: string,
): Promise<CoverLetter | null> {
  const row = await repos.coverLetters.findOne({ where: { targetType, targetId } });
  return row ? toCoverLetter(row) : null;
}

export interface CoverLetterLookup {
  /** False when the opening or application itself does not exist. */
  found: boolean;
  coverLetter: CoverLetter | null;
}

/** Like `getCoverLetter`, but tells "no such target" apart from "no letter yet". */
export async function findCoverLetter(
  repos: Repos,
  targetType: CoverLetterTarget,
  targetId: string,
): Promise<CoverLetterLookup> {
  if (!(await targetExists(repos, targetType, targetId))) return { found: false, coverLetter: null };
  return { found: true, coverLetter: await getCoverLetter(repos, targetType, targetId) };
}

/**
 * Write the letter for this opening or application, replacing any earlier one. Null when
 * the target does not exist.
 */
export async function saveCoverLetter(
  repos: Repos,
  targetType: CoverLetterTarget,
  targetId: string,
  body: string,
): Promise<CoverLetter | null> {
  if (!(await targetExists(repos, targetType, targetId))) return null;
  const existing = await repos.coverLetters.findOne({ where: { targetType, targetId } });
  const row = existing
    ? await repos.coverLetters.update(existing.id, { body } as never)
    : await repos.coverLetters.create({ targetType, targetId, body } as never);
  return toCoverLetter(row);
}

/** Remove the letter. False when there was none. */
export async function deleteCoverLetter(
  repos: Repos,
  targetType: CoverLetterTarget,
  targetId: string,
): Promise<boolean> {
  const deleted = await repos.coverLetters.deleteMany({ where: { targetType, targetId } });
  return deleted > 0;
}

/** Which of these targets have a letter, in one query whatever the number of ids. */
export async function coverLetterTargetIds(
  repos: Repos,
  targetType: CoverLetterTarget,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await repos.coverLetters.findMany({
    where: [
      { field: 'targetType', op: 'eq', value: targetType },
      { field: 'targetId', op: 'in', value: [...new Set(ids)] },
    ],
  });
  return new Set(rows.map((row) => row.targetId));
}

/** Add `hasCoverLetter` to each opening of a list. */
export async function withCoverLetterFlags<T extends { id: string }>(
  repos: Repos,
  openings: readonly T[],
): Promise<(T & { hasCoverLetter: boolean })[]> {
  const ids = await coverLetterTargetIds(
    repos,
    'opening',
    openings.map((opening) => opening.id),
  );
  return openings.map((opening) => ({ ...opening, hasCoverLetter: ids.has(opening.id) }));
}

/** Move a letter from one target to another, as converting an opening does. */
export async function retargetCoverLetter(
  repos: Repos,
  from: { targetType: CoverLetterTarget; targetId: string },
  to: { targetType: CoverLetterTarget; targetId: string },
): Promise<void> {
  await repos.coverLetters.updateMany(
    { where: { targetType: from.targetType, targetId: from.targetId } },
    { targetType: to.targetType, targetId: to.targetId } as never,
  );
}

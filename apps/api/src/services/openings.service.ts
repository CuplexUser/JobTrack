/**
 * Job openings — opportunities saved for later.
 *
 * Deliberately thin next to `applications.service.ts`: no status pipeline, no tags, no
 * linked notes, because the whole point is to capture something in ten seconds when you do
 * not yet have (or want to spend) what a real application record needs. `convertOpening` is
 * the bridge back: it builds the same `CreateApplicationData` the New Application form
 * would and hands it to `createApplication`, so a converted opening is validated and stored
 * exactly like one entered by hand — company resolution, the opening status event, the
 * linked notes, all included. A cover letter written for the opening moves to the application.
 */

import type { TxContext } from 'repolayer';
import {
  canonicalJobUrl,
  companyKey,
  deadlineFromText,
  displayName,
  matchesAnyLocation,
  normalizeText,
  parseDateOnly,
  titleKey,
  todayDateOnly,
  type ApplicationStatus,
  type JobApplicationView,
  type JobOpeningView,
  type OpeningFilter,
} from '@jobtrack/shared';
import { scopedRepos, type Repos } from '../db/repos.js';
import type { JobOpeningRow } from '../db/schema.js';
import { toCompany, toOpening } from '../db/mappers.js';
import { hydrateApplications, missingCompany } from '../db/hydrate.js';
import { findCompanyByName, resolveCompany } from './companies.service.js';
import { createApplication, type CreateApplicationData } from './applications.service.js';
import { detachTarget } from './contacts.service.js';
import { retargetCoverLetter } from './cover-letters.service.js';

async function hydrateOpening(repos: Repos, row: JobOpeningRow): Promise<JobOpeningView> {
  const companyRow = await repos.companies.findById(row.companyId);
  return { ...toOpening(row), company: companyRow ? toCompany(companyRow) : missingCompany(row.companyId) };
}

/**
 * Saved openings, newest first, narrowed by `filter`.
 *
 * The text, location and source filters run in memory after the read: an opening list is
 * short, the location match is an OR repolayer cannot express, and `q` spans the company
 * name, which lives in another table.
 */
export async function listOpenings(
  repos: Repos,
  filter: Partial<OpeningFilter> = {},
): Promise<JobOpeningView[]> {
  const openings = await readOpenings(repos, filter.includeArchived ?? false);
  const words = normalizeText(filter.q ?? '').split(' ').filter(Boolean);
  const source = normalizeText(filter.source ?? '');

  return openings.filter((opening) => {
    if (!matchesAnyLocation(opening.location, filter.location)) return false;
    if (source && !normalizeText(opening.sourceName ?? '').includes(source)) return false;
    if (words.length > 0) {
      const haystack = normalizeText(
        [opening.jobTitle, opening.company.name, opening.location, opening.description, opening.notes].filter(Boolean).join(' '),
      );
      if (!words.every((word) => haystack.includes(word))) return false;
    }
    return true;
  });
}

async function readOpenings(repos: Repos, includeArchived: boolean): Promise<JobOpeningView[]> {
  const rows = await repos.jobOpenings.findMany({
    ...(includeArchived ? {} : { where: { archived: false } }),
    // `savedOn` is a date with no time in it, so a day's worth of openings would otherwise
    // come back in whatever order the table happens to hold them — which is insertion
    // order, the exact opposite of newest first. `createdAt` breaks the tie the way the
    // user means it: the one saved last is the one listed first.
    orderBy: [
      { field: 'savedOn', direction: 'desc' },
      { field: 'createdAt', direction: 'desc' },
    ],
  });
  if (rows.length === 0) return [];

  const companyIds = [...new Set(rows.map((r) => r.companyId))];
  const companies = await repos.companies.findMany({
    where: [{ field: 'id', op: 'in', value: companyIds }],
  });
  const companyById = new Map(companies.map((c) => [c.id, toCompany(c)]));

  return rows.map((row) => ({
    ...toOpening(row),
    company: companyById.get(row.companyId) ?? missingCompany(row.companyId),
  }));
}

export async function getOpening(repos: Repos, id: string): Promise<JobOpeningView | null> {
  const row = await repos.jobOpenings.findById(id);
  if (!row) return null;
  return hydrateOpening(repos, row);
}

export interface OpeningIdentity {
  companyName: string;
  jobTitle: string;
  jobUrl: string | null;
}

/**
 * The opening this posting has already been saved as, if it has.
 *
 * "The same posting" is decided in two steps, and the order matters:
 *
 * - **Two links that canonicalize the same** is the same posting, full stop — that is the
 *   case the browser extension hits when the same tab is clipped twice.
 * - **Two links that differ** are two postings, even at the same company under the same
 *   title: the same role advertised in Stockholm and in Berlin is two ads, and saving both
 *   is the point of saving anything.
 * - Only when a link is missing on one side does the company-and-title comparison decide,
 *   which is what catches the same role captured once from a page and once by hand.
 *
 * Archived openings count. One archived because it became an application is the strongest
 * possible reason not to silently save a third copy of the same ad — the caller says so
 * rather than pretending nothing was found.
 */
export async function findMatchingOpening(
  repos: Repos,
  posting: OpeningIdentity,
): Promise<JobOpeningView | null> {
  const company = await findCompanyByName(repos, posting.companyName);
  // No company means no opening can be under it, so there is nothing to collide with.
  if (!company) return null;

  const rows = await repos.jobOpenings.findMany({
    where: { companyId: company.id },
    orderBy: [{ field: 'savedOn', direction: 'desc' }],
  });

  const match = rows.find((row) => samePosting(posting, row));
  return match ? hydrateOpening(repos, match) : null;
}

/**
 * Whether a stored record holds the same posting as `posting`, by the rule
 * `findMatchingOpening` documents: two links decide it when both exist, the normalized
 * title decides it when either is missing. Company is the caller's concern.
 */
export function samePosting(
  posting: Pick<OpeningIdentity, 'jobTitle' | 'jobUrl'>,
  row: { jobTitle: string; jobUrl: string | null },
): boolean {
  const url = specificJobUrl(posting.jobUrl);
  const rowUrl = specificJobUrl(row.jobUrl);
  if (url && rowUrl) return url === rowUrl;
  const key = titleKey(posting.jobTitle);
  return key !== '' && titleKey(row.jobTitle) === key;
}

/**
 * `canonicalJobUrl`, but null for a bare domain — a company's careers home page rather than
 * a link to one specific posting. That kind of link says nothing about which job it is, so
 * treating it as "this posting" would make it collide with every other job saved from the
 * same site and, worse, block the title match this same-URL check is meant to defer to: a
 * chat client that filled in the company's domain because no real link was on hand should
 * not stop "Cloud Engineer at Nexer Group" saved twice from being caught as one posting.
 *
 * A host can never itself contain `/` or `?` (`canonicalJobUrl`'s own parsing depends on
 * that), so either character surviving into the canonical form only happens when there was a
 * real path or query to go with it.
 */
function specificJobUrl(url: string | null): string | null {
  if (!url) return null;
  const canonical = canonicalJobUrl(url);
  return canonical && /[/?]/.test(canonical) ? canonical : null;
}

/**
 * The application this posting was already applied through, if any.
 *
 * Same rule as `findMatchingOpening`, over applications instead of openings. Saving an
 * opening for something already applied to adds a to-do for work that is done. Archived
 * applications count for the same reason archived openings do.
 */
export async function findMatchingApplication(
  repos: Repos,
  posting: OpeningIdentity,
): Promise<JobApplicationView | null> {
  const company = await findCompanyByName(repos, posting.companyName);
  if (!company) return null;

  const rows = await repos.applications.findMany({
    where: { companyId: company.id },
    orderBy: [{ field: 'appliedOn', direction: 'desc' }],
  });

  const match = rows.find((row) => samePosting(posting, row));
  if (!match) return null;
  const [view] = await hydrateApplications(repos, [match]);
  return view ?? null;
}

export interface CreateOpeningData {
  companyName: string;
  jobTitle: string;
  jobUrl: string | null;
  location: string | null;
  workMode: string;
  sourceName: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  /** The text of the ad. */
  description: string | null;
  notes: string | null;
  savedOn?: string;
  deadlineOn?: string | null;
}

export async function createOpening(repos: Repos, data: CreateOpeningData): Promise<JobOpeningView> {
  const display = displayName(data.companyName);
  if (!companyKey(display)) throw new Error('Company name cannot be empty');

  const savedOn = data.savedOn ?? todayDateOnly();
  // A deadline left out is still read from the ad or the notes when they state one: a posting
  // saved over MCP often carries "Sista ansökningsdag ..." in its text rather than in the field.
  const deadlineOn =
    data.deadlineOn || deadlineFromText(data.description, savedOn) || deadlineFromText(data.notes, savedOn);

  const created = await repos.jobOpenings.withTransaction(async (_tx, ctx: TxContext) => {
    const scoped = scopedRepos(repos, ctx);
    const company = await resolveCompany(scoped, display);

    return scoped.jobOpenings.create({
      companyId: company.id,
      jobTitle: data.jobTitle,
      jobUrl: data.jobUrl,
      location: data.location,
      workMode: data.workMode,
      sourceName: data.sourceName,
      salaryMin: data.salaryMin,
      salaryMax: data.salaryMax,
      salaryCurrency: data.salaryCurrency,
      description: data.description,
      notes: data.notes,
      savedOn: parseDateOnly(savedOn),
      deadlineOn: deadlineOn ? parseDateOnly(deadlineOn) : null,
      withdrawnOn: null,
      archived: false,
      convertedApplicationId: null,
    });
  });

  return hydrateOpening(repos, created);
}

export interface PatchOpeningData {
  companyName?: string;
  jobTitle?: string;
  jobUrl?: string | null;
  location?: string | null;
  workMode?: string;
  sourceName?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  description?: string | null;
  notes?: string | null;
  savedOn?: string;
  deadlineOn?: string | null;
  archived?: boolean;
}

export async function updateOpening(
  repos: Repos,
  id: string,
  patch: PatchOpeningData,
): Promise<JobOpeningView | null> {
  const existing = await repos.jobOpenings.findById(id);
  if (!existing) return null;

  const changes: Record<string, unknown> = {};
  if (patch.companyName !== undefined) {
    changes.companyId = (await resolveCompany(repos, patch.companyName)).id;
  }
  if (patch.jobTitle !== undefined) changes.jobTitle = patch.jobTitle;
  if (patch.jobUrl !== undefined) changes.jobUrl = patch.jobUrl;
  if (patch.location !== undefined) changes.location = patch.location;
  if (patch.workMode !== undefined) changes.workMode = patch.workMode;
  if (patch.sourceName !== undefined) changes.sourceName = patch.sourceName;
  if (patch.salaryMin !== undefined) changes.salaryMin = patch.salaryMin;
  if (patch.salaryMax !== undefined) changes.salaryMax = patch.salaryMax;
  if (patch.salaryCurrency !== undefined) changes.salaryCurrency = patch.salaryCurrency;
  if (patch.description !== undefined) changes.description = patch.description;
  if (patch.notes !== undefined) changes.notes = patch.notes;
  if (patch.savedOn !== undefined) changes.savedOn = parseDateOnly(patch.savedOn);
  if (patch.deadlineOn !== undefined) {
    changes.deadlineOn = patch.deadlineOn ? parseDateOnly(patch.deadlineOn) : null;
  }
  if (patch.archived !== undefined) changes.archived = patch.archived;
  const before = toOpening(existing);
  // New text that states a deadline fills it in when the opening has none and the edit sets
  // none. Only text this edit changed is read, so a deadline cleared earlier stays cleared.
  let deadlineOn = patch.deadlineOn;
  if (before.deadlineOn === null && !deadlineOn) {
    const savedOn = patch.savedOn ?? before.savedOn;
    const stated =
      (patch.description !== before.description ? deadlineFromText(patch.description, savedOn) : null) ??
      (patch.notes !== before.notes ? deadlineFromText(patch.notes, savedOn) : null);
    if (stated) {
      changes.deadlineOn = parseDateOnly(stated);
      deadlineOn = stated;
    }
  }
  // "Withdrawn" was found out about the posting as it was. A new link or deadline overrules it.
  if (
    (patch.jobUrl !== undefined && patch.jobUrl !== before.jobUrl) ||
    (deadlineOn !== undefined && deadlineOn !== before.deadlineOn)
  ) {
    changes.withdrawnOn = null;
  }

  const row =
    Object.keys(changes).length > 0
      ? await repos.jobOpenings.update(id, changes as never)
      : existing;

  return hydrateOpening(repos, row);
}

export async function deleteOpening(repos: Repos, id: string): Promise<boolean> {
  const existing = await repos.jobOpenings.findById(id);
  if (!existing) return false;
  await repos.jobOpenings.withTransaction(async (_tx, ctx: TxContext) => {
    const scoped = scopedRepos(repos, ctx);
    await detachTarget(scoped, 'opening', id);
    await scoped.coverLetters.deleteMany({ where: { targetType: 'opening', targetId: id } });
    const fitScore = await scoped.fitScores.findOne({ where: { openingId: id } });
    if (fitScore) await scoped.fitScores.delete(fitScore.id);
    await scoped.jobOpenings.delete(id);
  });
  return true;
}

export interface ConvertOpeningInput {
  appliedOn?: string;
  status?: ApplicationStatus;
  tags?: string[];
}

/**
 * Turn a saved opening into a real application. The opening is kept, not deleted — marked
 * `archived` with `convertedApplicationId` set, so it drops out of the active list while
 * still answering "what did I end up doing about this one?".
 */
export async function convertOpening(
  repos: Repos,
  id: string,
  input: ConvertOpeningInput,
): Promise<JobApplicationView | null> {
  const opening = await repos.jobOpenings.findById(id);
  if (!opening) return null;

  const company = await repos.companies.findById(opening.companyId);
  if (!company) throw new Error(`Opening ${id} has no company`);

  const data: CreateApplicationData = {
    companyName: company.name,
    jobTitle: opening.jobTitle,
    appliedOn: input.appliedOn ?? todayDateOnly(),
    status: input.status ?? 'applied',
    jobUrl: opening.jobUrl,
    location: opening.location,
    workMode: opening.workMode,
    sourceName: opening.sourceName,
    salaryMin: opening.salaryMin,
    salaryMax: opening.salaryMax,
    salaryCurrency: opening.salaryCurrency,
    followUpOn: null,
    tags: input.tags ?? [],
    posting: opening.description,
    notes: opening.notes,
  };

  const created = await createApplication(repos, data);
  await repos.jobOpenings.update(id, {
    archived: true,
    convertedApplicationId: created.id,
  } as never);
  // The letter written for the opening is the one sent with the application.
  await retargetCoverLetter(
    repos,
    { targetType: 'opening', targetId: id },
    { targetType: 'application', targetId: created.id },
  );

  return created;
}

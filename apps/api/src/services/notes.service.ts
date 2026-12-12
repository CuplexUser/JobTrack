/**
 * Notes.
 *
 * A note either hangs off a company, hangs off an application, or floats free. The target
 * is polymorphic (`targetType` + `targetId`), so listing notes with a readable label for
 * what they are attached to means resolving two different tables — done in two batched
 * reads rather than one per note.
 */

import { normalizeText, type Note, type NotePage, type NotePageQuery, type NoteTarget, type NoteWithTarget } from '@jobtrack/shared';
import type { Repos } from '../db/repos.js';
import { toNote } from '../db/mappers.js';
import { uniqueIds } from '../db/hydrate.js';

export interface ListNotesOptions {
  targetType?: NoteTarget;
  targetId?: string;
}

/** Pinned first, then most recently updated: the order every notes list shows. */
const NOTE_ORDER = [
  { field: 'pinned', direction: 'desc' },
  { field: 'updatedAt', direction: 'desc' },
] as const;

export async function listNotes(
  repos: Repos,
  options: ListNotesOptions = {},
): Promise<NoteWithTarget[]> {
  const where: Record<string, unknown> = {};
  if (options.targetType) where.targetType = options.targetType;
  if (options.targetId) where.targetId = options.targetId;

  const rows = await repos.notes.findMany({
    ...(Object.keys(where).length > 0 ? { where: where as never } : {}),
    orderBy: [...NOTE_ORDER],
  });

  return attachLabels(repos, rows.map(toNote));
}

/**
 * One page of the Notes page's list, searched here rather than in the browser so a search
 * covers every note and not only the pages loaded so far.
 *
 * The notes are read whole and paged by offset, like the applications list's in-memory
 * path: a personal tracker's notes run to hundreds, and what made the page slow was sending
 * and drawing every body, not reading the rows. Matching the name of what a note is attached
 * to needs the labels, so a search labels every note first; without one, only the page sent
 * is labeled.
 */
export async function pageNotes(repos: Repos, query: NotePageQuery): Promise<NotePage> {
  const rows = await repos.notes.findMany({
    ...(query.targetType ? { where: { targetType: query.targetType } as never } : {}),
    orderBy: [...NOTE_ORDER],
  });
  const notes = rows.map(toNote);
  const offset = Math.max(0, Number(query.cursor ?? 0) || 0);

  const words = normalizeText(query.q ?? '').split(' ').filter(Boolean);
  let matching: NoteWithTarget[] | null = null;
  if (words.length > 0) {
    matching = (await attachLabels(repos, notes)).filter((note) => {
      const haystack = normalizeText([note.title, note.body, note.targetLabel].filter(Boolean).join(' '));
      return words.every((word) => haystack.includes(word));
    });
  }

  const total = matching?.length ?? notes.length;
  const page = matching
    ? matching.slice(offset, offset + query.limit)
    : await attachLabels(repos, notes.slice(offset, offset + query.limit));
  const next = offset + page.length;
  return { notes: page, cursor: next < total ? String(next) : null, hasMore: next < total, total };
}

/**
 * Resolve each note's target to a human-readable label.
 *
 * Two queries total — one for the companies, one for the applications — regardless of how
 * many notes there are.
 */
async function attachLabels(repos: Repos, notes: Note[]): Promise<NoteWithTarget[]> {
  const companyIds = uniqueIds(
    notes.filter((n) => n.targetType === 'company' && n.targetId).map((n) => n.targetId!),
  );
  const applicationIds = uniqueIds(
    notes.filter((n) => n.targetType === 'application' && n.targetId).map((n) => n.targetId!),
  );

  const [companies, applications] = await Promise.all([
    companyIds.length > 0
      ? repos.companies.findMany({ where: [{ field: 'id', op: 'in', value: companyIds }] })
      : Promise.resolve([]),
    applicationIds.length > 0
      ? repos.applications.findMany({ where: [{ field: 'id', op: 'in', value: applicationIds }] })
      : Promise.resolve([]),
  ]);

  const companyNames = new Map(companies.map((c) => [c.id, c.name]));
  const applicationTitles = new Map(applications.map((a) => [a.id, a.jobTitle]));

  return notes.map((note) => ({
    ...note,
    targetLabel:
      note.targetType === 'company'
        ? (companyNames.get(note.targetId ?? '') ?? null)
        : note.targetType === 'application'
          ? (applicationTitles.get(note.targetId ?? '') ?? null)
          : null,
  }));
}

export async function createNote(
  repos: Repos,
  input: { title: string; body: string; targetType: NoteTarget; targetId: string | null; pinned: boolean },
): Promise<Note> {
  // A standalone note must not carry a dangling target id.
  const targetId = input.targetType === 'standalone' ? null : input.targetId;
  const row = await repos.notes.create({ ...input, targetId });
  return toNote(row);
}

export async function updateNote(
  repos: Repos,
  id: string,
  patch: {
    title?: string;
    body?: string;
    targetType?: NoteTarget;
    targetId?: string | null;
    pinned?: boolean;
  },
): Promise<Note | null> {
  const existing = await repos.notes.findById(id);
  if (!existing) return null;

  const changes: Record<string, unknown> = {};
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.body !== undefined) changes.body = patch.body;
  if (patch.pinned !== undefined) changes.pinned = patch.pinned;
  if (patch.targetType !== undefined) {
    changes.targetType = patch.targetType;
    // Re-targeting to standalone clears the id, even if the caller did not say so.
    if (patch.targetType === 'standalone') changes.targetId = null;
  }
  if (patch.targetId !== undefined && changes.targetId === undefined) {
    changes.targetId = patch.targetId;
  }

  if (Object.keys(changes).length === 0) return toNote(existing);
  return toNote(await repos.notes.update(id, changes as never));
}

export async function deleteNote(repos: Repos, id: string): Promise<boolean> {
  const existing = await repos.notes.findById(id);
  if (!existing) return false;
  await repos.notes.delete(id);
  return true;
}

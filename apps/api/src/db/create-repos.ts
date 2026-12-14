/**
 * The one module that knows which database engine is underneath.
 *
 * Everything else in the API takes a `Repos` (see `repos.ts`) and cannot tell SQLite from
 * Postgres — which is the entire reason for building on repolayer. This file is where that
 * choice actually gets made, which is also why it is kept separate from `repos.ts`: `repolayer`'s
 * `createRepo` dynamically imports whichever driver `config.driver` names, and none of that
 * — nor a real database connection — has any business in a browser bundle.
 */

import { createRepo, type Repo, type Schema } from 'repolayer';
import type { Config, DriverName } from '../config.js';
import { readDeadlinesFromNotesOnce } from '../services/deadlines.service.js';
import { addMissingColumns } from './migrate.js';
import type { RepoBundle } from './repos.js';
import {
  appSettingSchema,
  applicationSchema,
  companySchema,
  contactLinkSchema,
  contactSchema,
  coverLetterSchema,
  fitScoreSchema,
  interactionSchema,
  jobOpeningSchema,
  noteSchema,
  searchVectorSchema,
  statusEventSchema,
  tagLinkSchema,
  tagSchema,
  type AppSettingRow,
  type ApplicationRow,
  type CompanyRow,
  type ContactLinkRow,
  type ContactRow,
  type CoverLetterRow,
  type FitScoreRow,
  type InteractionRow,
  type JobOpeningRow,
  type NoteRow,
  type SearchVectorRow,
  type StatusEventRow,
  type TagLinkRow,
  type TagRow,
} from './schema.js';

/**
 * repolayer takes connection settings per driver. Repos pointed at the same SQLite file
 * share one connection automatically, which is what makes `repo.with(ctx)` work across
 * tables — a transaction that spans companies and applications is not optional here, since
 * creating an application may create its company in the same breath.
 */
function connectionFor(config: Config): Record<string, unknown> {
  switch (config.driver) {
    case 'sqlite':
      return { file: config.databaseFile, busyTimeoutMs: 5000 };
    case 'postgres':
    case 'mysql': {
      if (!config.databaseUrl) {
        throw new Error(`DATABASE_URL is required when DB_DRIVER=${config.driver}`);
      }
      return { connectionString: config.databaseUrl, max: 10 };
    }
  }
}

export async function createRepos(config: Config): Promise<RepoBundle> {
  const driver = config.driver as DriverName;
  const connection = connectionFor(config);

  // The explicit timestamp field names rather than `timestamps: true`: the SQLite adapter
  // honors the shorthand, but MemoryRepo leaves both fields null under it, so tests would
  // diverge from production on something neither would obviously report.
  const common = {
    driver,
    connection,
    ids: 'uuid',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
    ensureTable: true,
  } as const;

  /** Open a table, creating it or adding the columns a newer version of the schema brought. */
  async function open<T>(table: string, schema: Schema): Promise<Repo<T>> {
    const repo = await createRepo<T>({ ...common, table, schema });
    await addMissingColumns(config, table, schema, repo);
    return repo;
  }

  // Built sequentially rather than with Promise.all: on SQLite these share one connection
  // and one writer, and racing seven CREATE TABLE statements through it buys nothing.
  const companies = await open<CompanyRow>('companies', companySchema);
  const applications = await open<ApplicationRow>('job_applications', applicationSchema);
  const tags = await open<TagRow>('tags', tagSchema);
  const tagLinks = await open<TagLinkRow>('tag_links', tagLinkSchema);
  const notes = await open<NoteRow>('notes', noteSchema);
  const statusEvents = await open<StatusEventRow>('status_events', statusEventSchema);
  const searchVectors = await open<SearchVectorRow>('search_vectors', searchVectorSchema);
  const jobOpenings = await open<JobOpeningRow>('job_openings', jobOpeningSchema);
  const fitScores = await open<FitScoreRow>('fit_scores', fitScoreSchema);
  const contacts = await open<ContactRow>('contacts', contactSchema);
  const interactions = await open<InteractionRow>('interactions', interactionSchema);
  const contactLinks = await open<ContactLinkRow>('contact_links', contactLinkSchema);
  const appSettings = await open<AppSettingRow>('app_settings', appSettingSchema);
  const coverLetters = await open<CoverLetterRow>('cover_letters', coverLetterSchema);

  const repos: RepoBundle = {
    companies,
    applications,
    tags,
    tagLinks,
    notes,
    statusEvents,
    searchVectors,
    jobOpenings,
    fitScores,
    contacts,
    interactions,
    contactLinks,
    appSettings,
    coverLetters,
    async close() {
      // Closing every repo is correct even when they share a pool: repolayer closes a pool
      // it created once, and leaves one that was passed in alone.
      await Promise.allSettled([
        companies.close(),
        applications.close(),
        tags.close(),
        tagLinks.close(),
        notes.close(),
        statusEvents.close(),
        searchVectors.close(),
        jobOpenings.close(),
        fitScores.close(),
        contacts.close(),
        interactions.close(),
        contactLinks.close(),
        appSettings.close(),
        coverLetters.close(),
      ]);
    },
  };

  // Openings saved before deadlines were kept often state one in their notes. Worth having, but
  // never worth failing to start over.
  try {
    await readDeadlinesFromNotesOnce(repos);
  } catch (error) {
    console.warn('[db] could not read deadlines from older openings:', error);
  }
  return repos;
}

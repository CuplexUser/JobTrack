/**
 * Every table, described with repolayer's schema descriptor.
 *
 * Two conventions run through all of them:
 *
 * 1. **Fields are camelCase, columns are snake_case.** repolayer's `column` option maps
 *    between them, so application code never types an underscore and the database never
 *    sees a capital letter.
 *
 * 2. **No column is named after a reserved word.** repolayer never quotes identifiers (a
 *    deliberate trade documented in its engines.md), so a column called `order`, `rank` or
 *    `position` would compile to broken SQL on at least one engine. That is why the job
 *    title column is `job_title` and not `position`, and why the status event's free text
 *    is `comment_text` rather than `comment`.
 *
 * A new field on an existing table must be nullable: `migrate.ts` adds its column to databases
 * that predate it.
 */

import { defineSchema, type Infer } from 'repolayer';

/** Every table carries these, maintained by repolayer rather than by database defaults. */
const timestampFields = {
  createdAt: { type: 'date', column: 'created_at' },
  updatedAt: { type: 'date', column: 'updated_at' },
} as const;

export const companySchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  name: { type: 'string' },
  /** Normalized for duplicate detection; unique so two spellings cannot both take root. */
  nameKey: { type: 'string', unique: true, column: 'name_key' },
  website: { type: 'string', nullable: true },
  location: { type: 'string', nullable: true },
  archived: { type: 'boolean' },
  ...timestampFields,
});

export const applicationSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  companyId: { type: 'string', column: 'company_id' },
  jobTitle: { type: 'string', column: 'job_title' },
  titleKey: { type: 'string', column: 'title_key' },
  appliedOn: { type: 'date', column: 'applied_on' },
  /**
   * Denormalized from `appliedOn`. repolayer has no SQL date functions, so this is what
   * turns "show me March 2026" into an indexed equality filter that compiles identically
   * on SQLite and Postgres. Written in exactly one place: applications.service.ts.
   */
  periodYear: { type: 'integer', column: 'period_year' },
  periodMonth: { type: 'integer', column: 'period_month' },
  status: { type: 'string' },
  jobUrl: { type: 'string', nullable: true, column: 'job_url' },
  location: { type: 'string', nullable: true },
  workMode: { type: 'string', column: 'work_mode' },
  sourceName: { type: 'string', nullable: true, column: 'source_name' },
  salaryMin: { type: 'integer', nullable: true, column: 'salary_min' },
  salaryMax: { type: 'integer', nullable: true, column: 'salary_max' },
  salaryCurrency: { type: 'string', nullable: true, column: 'salary_currency' },
  followUpOn: { type: 'date', nullable: true, column: 'follow_up_on' },
  archived: { type: 'boolean' },
  ...timestampFields,
});

export const tagSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  name: { type: 'string' },
  nameKey: { type: 'string', unique: true, column: 'name_key' },
  color: { type: 'string', nullable: true },
  scope: { type: 'string' },
  ...timestampFields,
});

/**
 * Polymorphic junction between tags and the things they label.
 *
 * repolayer has no joins, so this is read with a batched `in` on `target_id` and stitched
 * in memory by hydrate.ts — never one query per row.
 */
export const tagLinkSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  tagId: { type: 'string', column: 'tag_id' },
  targetType: { type: 'string', column: 'target_type' },
  targetId: { type: 'string', column: 'target_id' },
  ...timestampFields,
});

export const noteSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  title: { type: 'string' },
  body: { type: 'string' },
  targetType: { type: 'string', column: 'target_type' },
  targetId: { type: 'string', nullable: true, column: 'target_id' },
  pinned: { type: 'boolean' },
  ...timestampFields,
});

/** The dated audit trail. Written automatically whenever an application's status changes. */
export const statusEventSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  applicationId: { type: 'string', column: 'application_id' },
  fromStatus: { type: 'string', nullable: true, column: 'from_status' },
  toStatus: { type: 'string', column: 'to_status' },
  occurredOn: { type: 'date', column: 'occurred_on' },
  commentText: { type: 'string', nullable: true, column: 'comment_text' },
  ...timestampFields,
});

/**
 * Embeddings, kept off the hot application row so a list query never drags 384 floats per
 * record across the wire. `textHash` makes re-embedding idempotent: on startup only rows
 * whose composed text actually changed are recomputed.
 */
export const searchVectorSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  targetType: { type: 'string', column: 'target_type' },
  targetId: { type: 'string', column: 'target_id' },
  model: { type: 'string' },
  dim: { type: 'integer' },
  /** The vector as JSON, from before `vector`. Emptied once converted; see `search/vector-codec.ts`. */
  embedding: { type: 'json' },
  /** The vector as packed 32-bit floats. The column name avoids VECTOR, a type on some engines. */
  vector: { type: 'binary', nullable: true, column: 'vector_bytes' },
  textHash: { type: 'string', column: 'text_hash' },
  ...timestampFields,
});

/**
 * A saved opportunity — "found this, don't have time to apply right now". Deliberately
 * thinner than `applicationSchema`: no status pipeline, no tags, no linked notes, just
 * enough to remember the posting until it becomes a real application.
 *
 * `convertedApplicationId` is set once, by `convertOpening`, and never cleared — it is the
 * trace of what this opening became, not a piece of state anything else edits.
 */
export const jobOpeningSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  companyId: { type: 'string', column: 'company_id' },
  jobTitle: { type: 'string', column: 'job_title' },
  jobUrl: { type: 'string', nullable: true, column: 'job_url' },
  location: { type: 'string', nullable: true },
  workMode: { type: 'string', column: 'work_mode' },
  sourceName: { type: 'string', nullable: true, column: 'source_name' },
  salaryMin: { type: 'integer', nullable: true, column: 'salary_min' },
  salaryMax: { type: 'integer', nullable: true, column: 'salary_max' },
  salaryCurrency: { type: 'string', nullable: true, column: 'salary_currency' },
  /** The text of the ad. Null on openings saved before it was kept apart from the notes. */
  description: { type: 'string', nullable: true },
  notes: { type: 'string', nullable: true },
  savedOn: { type: 'date', column: 'saved_on' },
  /** The last day to apply. Null when the posting states none. */
  deadlineOn: { type: 'date', nullable: true, column: 'deadline_on' },
  /** The day a check found the posting taken down, whatever its deadline said. */
  withdrawnOn: { type: 'date', nullable: true, column: 'withdrawn_on' },
  archived: { type: 'boolean' },
  convertedApplicationId: { type: 'string', nullable: true, column: 'converted_application_id' },
  ...timestampFields,
});

/**
 * A person in the user's network.
 *
 * `companyKey` is `companyKey(companyName)`, stored rather than linking to a company row: a
 * LinkedIn import brings in hundreds of employers the user will never apply to, and the key
 * finds "who do I know here" against a company that exists now or is created later.
 */
export const contactSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  name: { type: 'string' },
  nameKey: { type: 'string', column: 'name_key' },
  companyName: { type: 'string', nullable: true, column: 'company_name' },
  companyKey: { type: 'string', nullable: true, column: 'company_key' },
  headline: { type: 'string', nullable: true },
  email: { type: 'string', nullable: true },
  phone: { type: 'string', nullable: true },
  linkedinUrl: { type: 'string', nullable: true, column: 'linkedin_url' },
  relationship: { type: 'string' },
  about: { type: 'string', nullable: true },
  reconnectOn: { type: 'date', nullable: true, column: 'reconnect_on' },
  connectedOn: { type: 'date', nullable: true, column: 'connected_on' },
  archived: { type: 'boolean' },
  ...timestampFields,
});

/** A dated conversation with a contact. Column names are suffixed to stay clear of engine keywords. */
export const interactionSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  contactId: { type: 'string', column: 'contact_id' },
  occurredOn: { type: 'date', column: 'occurred_on' },
  channel: { type: 'string', column: 'channel_name' },
  direction: { type: 'string' },
  summary: { type: 'string', column: 'summary_text' },
  applicationId: { type: 'string', nullable: true, column: 'application_id' },
  ...timestampFields,
});

/**
 * A contact's part in one application or opening. Polymorphic like `tag_links`. The field is
 * `role`, but the column is `link_role`: ROLE is a keyword on Postgres and MySQL.
 */
export const contactLinkSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  contactId: { type: 'string', column: 'contact_id' },
  targetType: { type: 'string', column: 'target_type' },
  targetId: { type: 'string', column: 'target_id' },
  role: { type: 'string', column: 'link_role' },
  ...timestampFields,
});

/**
 * Small, whole documents keyed by name: the user's profile, their automation rules, and the
 * bookkeeping background jobs keep. A key-value table rather than a table per document, so a
 * new setting never needs a new table (and so never needs the backup format to learn one).
 */
export const appSettingSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  settingKey: { type: 'string', unique: true, column: 'setting_key' },
  value: { type: 'json' },
  ...timestampFields,
});

/**
 * A saved opening's fit score, computed once and read by every surface — the whole point
 * being that the web app and the MCP server, which run as separate processes with their own
 * in-memory search index (see `search/index.ts`'s header), must never compute this
 * themselves on a read and risk disagreeing. `fingerprint` is what decides whether a stored
 * row is still good: a hash of everything that went into it (the opening's own fields, the
 * profile, and the fit weights), so it is recomputed exactly when one of those actually
 * changed, the same "recompute only what changed" idea `search_vectors`' `textHash` uses.
 */
export const fitScoreSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  openingId: { type: 'string', unique: true, column: 'opening_id' },
  score: { type: 'integer' },
  reasons: { type: 'json' },
  semanticUsed: { type: 'boolean', column: 'semantic_used' },
  fingerprint: { type: 'string' },
  /**
   * How close the ad reads to the profile summary, with a hash of the two texts. By far the
   * slowest part of a score, kept so that a change of weights or keywords need not repeat it.
   */
  similarity: { type: 'number', nullable: true },
  similarityKey: { type: 'string', nullable: true, column: 'similarity_key' },
  ...timestampFields,
});

/**
 * A cover letter for an opening or an application, polymorphic like `contact_links`. One letter
 * per target, which the service enforces; converting an opening re-targets its letter to the
 * application it became.
 */
export const coverLetterSchema = defineSchema({
  id: { type: 'string', primaryKey: true },
  targetType: { type: 'string', column: 'target_type' },
  targetId: { type: 'string', column: 'target_id' },
  body: { type: 'string' },
  ...timestampFields,
});

export type CompanyRow = Infer<typeof companySchema>;
export type CoverLetterRow = Infer<typeof coverLetterSchema>;
export type AppSettingRow = Infer<typeof appSettingSchema>;
export type ContactRow = Infer<typeof contactSchema>;
export type InteractionRow = Infer<typeof interactionSchema>;
export type ContactLinkRow = Infer<typeof contactLinkSchema>;
export type ApplicationRow = Infer<typeof applicationSchema>;
export type TagRow = Infer<typeof tagSchema>;
export type TagLinkRow = Infer<typeof tagLinkSchema>;
export type NoteRow = Infer<typeof noteSchema>;
export type StatusEventRow = Infer<typeof statusEventSchema>;
export type SearchVectorRow = Infer<typeof searchVectorSchema>;
export type JobOpeningRow = Infer<typeof jobOpeningSchema>;
export type FitScoreRow = Infer<typeof fitScoreSchema>;

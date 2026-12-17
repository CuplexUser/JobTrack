/**
 * Zod schemas shared by the API (request validation) and the web app (form validation), so
 * the two cannot disagree about what a valid application looks like.
 */

import { z } from 'zod';
import {
  APPLICATION_STATUSES,
  CHANNELS,
  CONTACT_LINK_TARGETS,
  CONTACT_ROLES,
  DEFAULT_EXPORT_FIELDS,
  DIRECTIONS,
  EXPORT_FIELDS,
  type ExportField,
  WORK_MODES,
  NOTE_TARGETS,
  RELATIONSHIPS,
  TAG_SCOPES,
  LINK_TARGETS,
  COVER_LETTER_TARGETS,
} from './types.js';
import { STATISTICS_GRANULARITIES } from './statistics.js';
import { dedupeLocationTiers, duplicatePlace } from './locations.js';

/** A calendar day. Kept as a string end to end; see periods.ts for why. */
export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a YYYY-MM-DD date');

/** A calendar day that may be left out or cleared. */
const optionalDate = dateOnly.nullish().transform((v) => v ?? null);

/** Trimmed free text where an empty box means "not set" rather than an empty string. */
const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v));

export const statusSchema = z.enum(APPLICATION_STATUSES);
export const workModeSchema = z.enum(WORK_MODES);
export const noteTargetSchema = z.enum(NOTE_TARGETS);
export const tagScopeSchema = z.enum(TAG_SCOPES);
export const linkTargetSchema = z.enum(LINK_TARGETS);

const tagList = z.array(z.string().trim().min(1).max(60)).max(30);

/**
 * Creating an application. `companyName` rather than `companyId`: the form lets you type a
 * new employer, and the API resolves-or-creates the company inside one transaction. Tags
 * work the same way, by name.
 */
export const createApplicationSchema = z
  .object({
    companyName: z.string().trim().min(1, 'Company is required').max(200),
    jobTitle: z.string().trim().min(1, 'Job title is required').max(200),
    appliedOn: dateOnly,
    status: statusSchema.default('applied'),
    jobUrl: optionalTrimmed(2000),
    location: optionalTrimmed(200),
    workMode: workModeSchema.default('unspecified'),
    sourceName: optionalTrimmed(120),
    salaryMin: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((v) => v ?? null),
    salaryMax: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((v) => v ?? null),
    salaryCurrency: optionalTrimmed(8),
    followUpOn: dateOnly.nullish().transform((v) => v ?? null),
    tags: tagList.default([]),
    /** Free-text notes typed straight into the form; stored as a linked note. */
    notes: optionalTrimmed(20000),
  })
  .refine((v) => v.salaryMin === null || v.salaryMax === null || v.salaryMin <= v.salaryMax, {
    message: 'Minimum salary cannot exceed the maximum',
    path: ['salaryMin'],
  });

/**
 * Partial update. Declared separately rather than via `.partial()`, because the refine on
 * the create schema wraps the object and makes it unavailable.
 */
export const patchApplicationSchema = z
  .object({
    companyName: z.string().trim().min(1).max(200).optional(),
    jobTitle: z.string().trim().min(1).max(200).optional(),
    appliedOn: dateOnly.optional(),
    status: statusSchema.optional(),
    /** Recorded on the status event when the status is what changed. */
    statusComment: z.string().trim().max(2000).nullish(),
    jobUrl: optionalTrimmed(2000).optional(),
    location: optionalTrimmed(200).optional(),
    workMode: workModeSchema.optional(),
    sourceName: optionalTrimmed(120).optional(),
    salaryMin: z.number().int().nonnegative().nullish(),
    salaryMax: z.number().int().nonnegative().nullish(),
    salaryCurrency: optionalTrimmed(8).optional(),
    followUpOn: dateOnly.nullish(),
    archived: z.boolean().optional(),
    tags: tagList.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const changeStatusSchema = z.object({
  status: statusSchema,
  occurredOn: dateOnly.optional(),
  comment: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => v ?? null),
});

/**
 * Repeatable query values arrive either as `?status=a&status=b` or `?status=a,b`.
 * Both are accepted and normalized to an array.
 */
const csvArray = <T extends z.ZodType<string, string>>(item: T) =>
  z.preprocess((v) => {
    if (v === undefined || v === null) return undefined;
    const parts = Array.isArray(v) ? v.map(String) : String(v).split(',');
    const cleaned = parts.map((p) => p.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }, z.array(item).optional());

/**
 * Like `csvArray`, but split on `|`. For values that legitimately contain commas — a
 * location is typically written "Stockholm, Sweden", and splitting that on the comma would
 * turn one place into two unrelated search terms.
 */
const pipeArray = <T extends z.ZodType<string, string>>(item: T) =>
  z.preprocess((v) => {
    if (v === undefined || v === null) return undefined;
    const parts = Array.isArray(v) ? v.map(String) : String(v).split('|');
    const cleaned = parts.map((p) => p.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }, z.array(item).optional());

/**
 * The list/filter query.
 *
 * The *same* object drives the list view, the search endpoint and both exports — which is
 * what makes "export exactly what I'm looking at" true rather than approximately true.
 * Everything arrives as a string in a URL, so numbers and booleans are coerced here.
 */
export const applicationFilterSchema = z.object({
  q: z.string().trim().max(300).optional(),
  year: z.coerce.number().int().min(1970).max(2200).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  status: csvArray(statusSchema),
  workMode: csvArray(workModeSchema),
  tags: csvArray(z.string()),
  /**
   * Any-of, case- and accent-insensitive *contains* match on the location text, so
   * "Stockholm" also finds "Stockholm, Sweden". `|`-separated in a URL.
   */
  location: pipeArray(z.string().max(200)),
  companyId: z.uuid().optional(),
  source: z.string().trim().max(120).optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  archived: z
    .enum(['true', 'false', 'all'])
    .default('false')
    .transform((v) => (v === 'all' ? ('all' as const) : v === 'true')),
  /** Only applications whose follow-up date has arrived and are not yet concluded. */
  followUpDue: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  sort: z.enum(['appliedOn', 'company', 'jobTitle', 'status', 'createdAt']).default('appliedOn'),
  direction: z.enum(['asc', 'desc']).default('desc'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});

export type ApplicationFilter = z.output<typeof applicationFilterSchema>;

/** The duplicates sweep's remove action: the records the user chose not to keep. */
export const bulkDeleteSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(500),
});

/**
 * One status change applied to several applications, such as "mark these ghosted". Each one
 * still gets its own dated status event, exactly as a single change would.
 */
export const bulkStatusChangeSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100),
  status: statusSchema,
  occurredOn: dateOnly.optional(),
  comment: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => v ?? null),
});

/** `true`/`false` from a URL, or a real boolean from JSON (an MCP tool call). */
const booleanish = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

/**
 * The openings list filter. Everything here is optional, and an empty filter lists what the
 * page always has: every opening not yet archived.
 */
export const openingFilterSchema = z.object({
  /** Include converted and hand-archived openings alongside the active ones. */
  includeArchived: booleanish,
  /** Words that must all appear in the title, company, location or notes. */
  q: z.string().trim().max(300).optional(),
  /** Same any-of contains match as the applications filter. `|`-separated in a URL. */
  location: pipeArray(z.string().max(200)),
  source: z.string().trim().max(120).optional(),
  /**
   * `fit` ranks by how well each opening matches the profile, `deadline` by how little time is
   * left to apply; newest first otherwise.
   */
  sort: z.enum(['savedOn', 'fit', 'deadline']).optional(),
  /** Leave out openings scoring below this. Ignored when there is no profile to score against. */
  minFit: z.coerce.number().int().min(0).max(100).optional(),
});

export type OpeningFilter = z.output<typeof openingFilterSchema>;

/**
 * The statistics page's query. No dates means everything on file up to today. Archived
 * applications count by default: statistics measure the effort that went out, and archiving
 * a finished application does not un-send it.
 */
export const statisticsQuerySchema = z
  .object({
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    granularity: z.enum(STATISTICS_GRANULARITIES).optional(),
    archived: z.enum(['all', 'false']).default('all'),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'The start date is after the end date', path: ['from'] });

export type StatisticsQuery = z.output<typeof statisticsQuerySchema>;

export const duplicateCheckSchema = z.object({
  company: z.string().trim().min(1).max(200),
  title: z.string().trim().max(200).optional().default(''),
  /** Set when editing, so a record does not report itself as its own duplicate. */
  excludeId: z.uuid().optional(),
});

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(300),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  types: csvArray(z.enum(['application', 'company', 'note', 'contact'])),
});

export const exportFieldSchema = z.enum(EXPORT_FIELDS);
export const exportFormatSchema = z.enum(['csv', 'xlsx']);
export type ExportFormat = z.output<typeof exportFormatSchema>;

/** Longest header a column can be given, in characters. */
export const EXPORT_HEADER_MAX = 80;

/** `null` → `undefined`, a JSON array string → the array; anything else is left for zod to judge. */
function jsonArray(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/**
 * Which columns, in which order, under which headers. Both optional: without `columns` the
 * export carries `DEFAULT_EXPORT_FIELDS` under their English headers, as it always did.
 * `headers` is a JSON array (a header may well contain a comma) matched to `columns` by
 * position; an empty one falls back to the English header for that column.
 */
export const exportQuerySchema = applicationFilterSchema
  .extend({
    format: exportFormatSchema.default('csv'),
    columns: csvArray(exportFieldSchema),
    headers: z.preprocess(
      jsonArray,
      z.array(z.string().trim().max(EXPORT_HEADER_MAX)).max(EXPORT_FIELDS.length).optional(),
    ),
  })
  .superRefine((query, ctx) => {
    if (query.columns && new Set(query.columns).size !== query.columns.length) {
      ctx.addIssue({ code: 'custom', path: ['columns'], message: 'A column can only be exported once' });
    }
    if (query.headers && query.headers.length !== (query.columns ?? DEFAULT_EXPORT_FIELDS).length) {
      ctx.addIssue({ code: 'custom', path: ['headers'], message: 'Expected one header per column' });
    }
  });

export type ExportQuery = z.output<typeof exportQuerySchema>;

export const createCompanySchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: optionalTrimmed(2000),
  location: optionalTrimmed(200),
  tags: tagList.default([]),
});

export const patchCompanySchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    website: optionalTrimmed(2000).optional(),
    location: optionalTrimmed(200).optional(),
    archived: z.boolean().optional(),
    tags: tagList.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(50000).default(''),
  targetType: noteTargetSchema.default('standalone'),
  targetId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  pinned: z.boolean().default(false),
});

export const patchNoteSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    body: z.string().max(50000).optional(),
    targetType: noteTargetSchema.optional(),
    targetId: z.uuid().nullish(),
    pinned: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

/** One page of the notes list: what the Notes page asks for as it loads more. */
export const notePageQuerySchema = z.object({
  targetType: noteTargetSchema.optional(),
  /** Words to find in the title, the body, or the name of what the note is attached to. */
  q: z.string().trim().max(200).optional(),
  /** 50, as on the applications list. */
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Where the previous page ended, as that page's `cursor` gave it. */
  cursor: z.string().optional(),
});

export type NotePageQuery = z.output<typeof notePageQuerySchema>;

export const createTagSchema = z.object({
  name: z.string().trim().min(1).max(60),
  color: optionalTrimmed(30),
  scope: tagScopeSchema.default('both'),
});

const OPENING_DESCRIPTION_HELP =
  "The ad's own text, complete and word for word, never a summary. The fit score is computed from it.";
const OPENING_NOTES_HELP =
  'Comments about the opening: your assessment, why it is interesting, what to check. Not the text of the ad.';

/**
 * A saved opportunity. Deliberately a smaller surface than `createApplicationSchema` — no
 * status, no follow-up, no tags — because an opening is a placeholder, not a tracked process
 * yet.
 */
const jobOpeningFields = z.object({
  companyName: z.string().trim().min(1, 'Company is required').max(200),
  jobTitle: z.string().trim().min(1, 'Job title is required').max(200),
  jobUrl: optionalTrimmed(2000),
  location: optionalTrimmed(200),
  workMode: workModeSchema.default('unspecified'),
  sourceName: optionalTrimmed(120),
  salaryMin: z
    .number()
    .int()
    .nonnegative()
    .nullish()
    .transform((v) => v ?? null),
  salaryMax: z
    .number()
    .int()
    .nonnegative()
    .nullish()
    .transform((v) => v ?? null),
  salaryCurrency: optionalTrimmed(8),
  description: optionalTrimmed(20000).describe(OPENING_DESCRIPTION_HELP),
  notes: optionalTrimmed(20000).describe(OPENING_NOTES_HELP),
  savedOn: dateOnly.optional(),
  /** The last day to apply, when the posting states one. */
  deadlineOn: optionalDate,
});

const salaryInOrder = (v: { salaryMin: number | null; salaryMax: number | null }) =>
  v.salaryMin === null || v.salaryMax === null || v.salaryMin <= v.salaryMax;
const salaryOrderIssue = { message: 'Minimum salary cannot exceed the maximum', path: ['salaryMin'] };

export const createJobOpeningSchema = jobOpeningFields.refine(salaryInOrder, salaryOrderIssue);

/**
 * `create_opening` over MCP: the same fields, plus the override for its duplicate check.
 * The REST route has no check to override, so the flag lives only here.
 */
export const createOpeningToolSchema = jobOpeningFields
  .extend({
    /** Save even when this posting is already saved or applied to. Only after the user says so. */
    allowDuplicate: z.boolean().default(false),
  })
  .refine(salaryInOrder, salaryOrderIssue);

export const patchJobOpeningSchema = z
  .object({
    companyName: z.string().trim().min(1).max(200).optional(),
    jobTitle: z.string().trim().min(1).max(200).optional(),
    jobUrl: optionalTrimmed(2000).optional(),
    location: optionalTrimmed(200).optional(),
    workMode: workModeSchema.optional(),
    sourceName: optionalTrimmed(120).optional(),
    salaryMin: z.number().int().nonnegative().nullish(),
    salaryMax: z.number().int().nonnegative().nullish(),
    salaryCurrency: optionalTrimmed(8).optional(),
    description: optionalTrimmed(20000).optional().describe(OPENING_DESCRIPTION_HELP),
    notes: optionalTrimmed(20000).optional().describe(OPENING_NOTES_HELP),
    savedOn: dateOnly.optional(),
    /** The last day to apply. Null clears it. */
    deadlineOn: dateOnly.nullish(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

/** Writing or replacing the cover letter of an opening or an application. */
export const coverLetterTargetSchema = z.enum(COVER_LETTER_TARGETS);

export const saveCoverLetterSchema = z.object({
  body: z.string().trim().min(1, 'A cover letter cannot be empty').max(20000),
});

/** Converting a saved opening into a real application — only what a draft cannot supply. */
export const convertJobOpeningSchema = z.object({
  appliedOn: dateOnly.optional(),
  status: statusSchema.optional(),
  tags: tagList.optional(),
});

/**
 * Capturing a posting from the web.
 *
 * `ingestUrlSchema` and `ingestTextSchema` are what the app sends *to* a parser;
 * `postingDraftSchema` is what comes back and what the extension posts to be saved. The
 * draft deliberately mirrors `createJobOpeningSchema` field for field — it is the same
 * record, one step earlier, while the user can still correct it.
 */
export const ingestUrlSchema = z.object({
  url: z.string().trim().min(1).max(2000),
});

export const ingestTextSchema = z.object({
  text: z.string().min(1).max(200000),
  url: optionalTrimmed(2000).optional(),
});

/**
 * Capture from an MCP client: a link to read, or text to parse (with the link it came from,
 * when there is one), optionally saved straight away as an opening.
 */
export const capturePostingSchema = z
  .object({
    url: z.string().trim().min(1).max(2000).optional(),
    text: z.string().min(1).max(200000).optional(),
    save: z.boolean().default(false),
    /** With `save`, stored as the opening's notes. The ad itself is saved as its description. */
    notes: optionalTrimmed(20000).describe(`With \`save\`: ${OPENING_NOTES_HELP}`),
    /** With `save`, save even when this posting is already saved or applied to. */
    allowDuplicate: z.boolean().default(false),
  })
  .refine((v) => v.url !== undefined || v.text !== undefined, {
    message: 'Give a url to read, or the posting text',
  });

/** How many postings one scoring request takes: a page of search results, not a crawl. */
export const MAX_POSTINGS_TO_SCORE = 25;

/**
 * A posting to score against the profile without saving it, such as one an assistant found
 * while searching. Only the title is required; whatever else is known sharpens the score.
 */
export const postingToScoreSchema = z.object({
  companyName: optionalTrimmed(200),
  jobTitle: z.string().trim().min(1, 'Job title is required').max(200),
  location: optionalTrimmed(200),
  workMode: workModeSchema.default('unspecified'),
  salaryMin: z
    .number()
    .int()
    .nonnegative()
    .nullish()
    .transform((v) => v ?? null),
  salaryMax: z
    .number()
    .int()
    .nonnegative()
    .nullish()
    .transform((v) => v ?? null),
  salaryCurrency: optionalTrimmed(8),
  /** The posting text, or as much of it as is known. */
  description: optionalTrimmed(20000),
});

export type PostingToScore = z.output<typeof postingToScoreSchema>;

export const scorePostingsSchema = z.object({
  postings: z.array(postingToScoreSchema).min(1).max(MAX_POSTINGS_TO_SCORE),
});

export const postingDraftSchema = z
  .object({
    companyName: z.string().trim().min(1, 'Company is required').max(200),
    jobTitle: z.string().trim().min(1, 'Job title is required').max(200),
    jobUrl: optionalTrimmed(2000),
    location: optionalTrimmed(200),
    workMode: workModeSchema.default('unspecified'),
    sourceName: optionalTrimmed(120),
    salaryMin: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((v) => v ?? null),
    salaryMax: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((v) => v ?? null),
    salaryCurrency: optionalTrimmed(8),
    description: optionalTrimmed(20000),
    /** Where older versions of the extension put the ad. Read into `description`, never kept as notes. */
    notes: optionalTrimmed(20000),
    deadlineOn: optionalDate,
  })
  .refine((v) => v.salaryMin === null || v.salaryMax === null || v.salaryMin <= v.salaryMax, {
    message: 'Minimum salary cannot exceed the maximum',
    path: ['salaryMin'],
  })
  .transform(({ notes, ...draft }) => ({ ...draft, description: draft.description ?? notes }));

/** Which configured database target to make active. */
export const switchDbTargetSchema = z.object({
  target: z.string().min(1),
});

// ---------------------------------------------------------------- networking

export const relationshipSchema = z.enum(RELATIONSHIPS);
export const channelSchema = z.enum(CHANNELS);
export const directionSchema = z.enum(DIRECTIONS);
export const contactLinkTargetSchema = z.enum(CONTACT_LINK_TARGETS);
export const contactRoleSchema = z.enum(CONTACT_ROLES);

/**
 * A person in the network. Only the name is required: a contact is often a name and an
 * employer scribbled down after an event, filled in later.
 */
export const createContactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  companyName: optionalTrimmed(200),
  headline: optionalTrimmed(300),
  email: optionalTrimmed(320),
  phone: optionalTrimmed(60),
  linkedinUrl: optionalTrimmed(2000),
  relationship: relationshipSchema.default('connection'),
  about: optionalTrimmed(20000),
  reconnectOn: dateOnly.nullish().transform((v) => v ?? null),
});

export const patchContactSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    companyName: optionalTrimmed(200).optional(),
    headline: optionalTrimmed(300).optional(),
    email: optionalTrimmed(320).optional(),
    phone: optionalTrimmed(60).optional(),
    linkedinUrl: optionalTrimmed(2000).optional(),
    relationship: relationshipSchema.optional(),
    about: optionalTrimmed(20000).optional(),
    reconnectOn: dateOnly.nullish(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const contactFilterSchema = z.object({
  /** Words that must all appear in the name, company, headline or notes about them. */
  q: z.string().trim().max(300).optional(),
  /** Everyone at this employer, matched by company key, so "Spotify AB" finds "Spotify". */
  company: z.string().trim().max(200).optional(),
  relationship: csvArray(relationshipSchema),
  /** Only contacts whose reconnect date has arrived. */
  reconnectDue: booleanish,
  includeArchived: booleanish,
  limit: z.coerce.number().int().min(1).max(5000).default(500),
});

export type ContactFilter = z.output<typeof contactFilterSchema>;

/**
 * Logging a conversation. `reconnectOn` is optional and moves the contact's reminder in the
 * same step (null clears it), since "talked to her, check back in a month" is one thought.
 */
export const createInteractionSchema = z.object({
  occurredOn: dateOnly.optional(),
  channel: channelSchema.default('linkedin'),
  direction: directionSchema.default('outbound'),
  summary: z.string().trim().min(1, 'Say what happened').max(5000),
  applicationId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  reconnectOn: dateOnly.nullish(),
});

export const linkContactSchema = z.object({
  targetType: contactLinkTargetSchema,
  targetId: z.uuid(),
  role: contactRoleSchema.default('contact'),
});

// ---------------------------------------------------------------- profile and rules

const shortList = (max: number) => z.array(z.string().trim().min(1).max(200)).max(max);

/** Most job titles the profile can list. */
export const MAX_TARGET_TITLES = 50;

/** Most words each of the profile's keyword lists (include and exclude) can hold. */
export const MAX_PROFILE_KEYWORDS = 50;

/** Most places the profile can list, across every priority level. */
export const MAX_PROFILE_LOCATIONS = 50;

/** Most priority levels the profile's locations can be split into. */
export const MAX_LOCATION_TIERS = 10;

/**
 * One priority level of preferred locations. Every place in a level counts the same, and a
 * posting in one of them earns `share` percent of the location fit weight. Levels are listed
 * best first, so the first level a posting matches is the one that counts.
 */
export const locationTierSchema = z.object({
  places: shortList(MAX_PROFILE_LOCATIONS).min(1),
  /** Percent of the location fit weight a posting in one of these places earns. */
  share: z.number().int().min(0).max(100).default(100),
});

export type LocationTier = z.output<typeof locationTierSchema>;

const locationTierList = z
  .array(locationTierSchema)
  .max(MAX_LOCATION_TIERS)
  .refine((tiers) => tiers.reduce((total, tier) => total + tier.places.length, 0) <= MAX_PROFILE_LOCATIONS, {
    message: `At most ${MAX_PROFILE_LOCATIONS} locations in total`,
  });

/** What a save must satisfy on top of `locationTierList`: every place in one level only. */
const uniqueLocationTierList = locationTierList.superRefine((tiers, ctx) => {
  const duplicate = duplicatePlace(tiers);
  if (duplicate) ctx.addIssue({ code: 'custom', message: `${duplicate} is in more than one priority level; keep it in one` });
});

/**
 * A profile stored before locations had priority levels kept them as a flat `locations` list,
 * every one worth full marks. Read that back as a single level at 100%, so an upgrade scores
 * every opening exactly as before.
 */
function migrateLegacyLocations(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('locations' in value)) return value;
  const { locations, ...rest } = value as Record<string, unknown>;
  if (rest.locationTiers !== undefined || !Array.isArray(locations)) return rest;
  return { ...rest, locationTiers: locations.length > 0 ? [{ places: locations, share: 100 }] : [] };
}

/**
 * A place saved in two levels, before that was refused, is kept in the higher one rather
 * than failing the whole profile, which would read back as unset and lose everything in it.
 */
function keepPlacesInOneLevel(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const tiers = (value as Record<string, unknown>).locationTiers;
  const wellFormed =
    Array.isArray(tiers) &&
    tiers.every((tier) => tier && typeof tier === 'object' && Array.isArray(tier.places) && tier.places.every((p: unknown) => typeof p === 'string'));
  return wellFormed ? { ...value, locationTiers: dedupeLocationTiers(tiers) } : value;
}

/**
 * What the user is looking for, used to rank openings by fit. Every part is optional, and a
 * part left empty is simply not scored.
 */
export const profileSchema = z.preprocess(
  (value) => keepPlacesInOneLevel(migrateLegacyLocations(value)),
  z.object({
    /** A CV or a few paragraphs about the user's experience, compared against posting text by meaning. */
    summary: optionalTrimmed(50000),
    targetTitles: shortList(MAX_TARGET_TITLES).default([]),
    /** Preferred locations in priority levels, best first. */
    locationTiers: locationTierList.default([]),
    workModes: z.array(workModeSchema).max(4).default([]),
    salaryFloor: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((v) => v ?? null),
    salaryCurrency: optionalTrimmed(8),
    includeKeywords: shortList(MAX_PROFILE_KEYWORDS).default([]),
    excludeKeywords: shortList(MAX_PROFILE_KEYWORDS).default([]),
  }),
);

export type Profile = z.output<typeof profileSchema>;

const knownPlace = z.string().trim().min(1).max(200);

/**
 * Places the user has used or added, offered when they type a location into a priority level.
 * Every ranked place is also known (the API adds it on save), so this is the full vocabulary
 * the Locations tab lets them tidy: fix a misspelling once and it is fixed everywhere.
 */
export const knownLocationsSchema = z.object({
  places: z.array(knownPlace).max(1000).default([]),
});

export type KnownLocations = z.output<typeof knownLocationsSchema>;

/** What a rename or removal changed: both lists, since either can reach into the profile. */
export interface KnownLocationChange {
  known: KnownLocations;
  profile: Profile;
}

export const knownLocationAddSchema = z.object({ place: knownPlace });

export const knownLocationRenameSchema = z.object({ from: knownPlace, to: knownPlace });

export const knownLocationRemoveSchema = z.object({ place: knownPlace });

/**
 * Changing some of the profile. Fields left out keep their stored value.
 *
 * Spelled out rather than `profileSchema.partial()`: zod still applies a field's `.default()`
 * inside `.partial()`, so a patch naming only `targetTitles` would come back with every list
 * reset to empty and wipe them on save.
 */
export const profilePatchSchema = z.object({
  summary: optionalTrimmed(50000).optional(),
  targetTitles: shortList(MAX_TARGET_TITLES).optional(),
  /** Replaced as a whole: send every level, best first, each place in one level only. */
  locationTiers: uniqueLocationTierList.optional(),
  workModes: z.array(workModeSchema).max(4).optional(),
  salaryFloor: z.number().int().nonnegative().nullish(),
  salaryCurrency: optionalTrimmed(8).optional(),
  includeKeywords: shortList(MAX_PROFILE_KEYWORDS).optional(),
  excludeKeywords: shortList(MAX_PROFILE_KEYWORDS).optional(),
});

/**
 * Which language the UI shows, shared between the web app and the Windows tray app so a choice
 * made in either one shows up in the other. `code` is a bare string, not an enum of known
 * languages: the set of languages either app actually ships is a UI concern (see `apps/web`'s
 * `SUPPORTED_LANGUAGES` and the Windows app's own list), not something the stored preference
 * should have to be re-validated against here. `null` means "no shared preference has been set
 * yet", which each app is free to resolve its own way (the browser's language, the Windows
 * display language, ...).
 */
export const languageSchema = z.object({
  code: optionalTrimmed(16),
});

export const languagePatchSchema = z.object({
  code: optionalTrimmed(16).optional(),
});

export type Language = z.output<typeof languageSchema>;

/**
 * One column in the saved export profile. `header: null` means "whatever the active language
 * calls this field", so switching the UI to Swedish also switches the headers, while a header
 * the user typed themselves stays exactly as typed in every language.
 */
export const exportColumnSettingSchema = z.object({
  field: exportFieldSchema,
  enabled: z.boolean().default(true),
  header: optionalTrimmed(EXPORT_HEADER_MAX),
});

export type ExportColumnSetting = z.output<typeof exportColumnSettingSchema>;

/**
 * Every field exactly once: the stored order first (a repeat dropped), then any field the
 * stored list does not mention, switched off. That is how a column added in a later version
 * shows up in an older saved profile without turning itself on.
 */
export function completeExportColumns(columns: readonly ExportColumnSetting[]): ExportColumnSetting[] {
  const seen = new Set<ExportField>();
  const complete: ExportColumnSetting[] = [];
  for (const column of columns) {
    if (seen.has(column.field)) continue;
    seen.add(column.field);
    complete.push(column);
  }
  for (const field of EXPORT_FIELDS) {
    if (!seen.has(field)) complete.push({ field, enabled: false, header: null });
  }
  return complete;
}

/** The profile nobody has changed yet: the classic six columns, translated headers. */
export function defaultExportColumns(): ExportColumnSetting[] {
  return completeExportColumns(DEFAULT_EXPORT_FIELDS.map((field) => ({ field, enabled: true, header: null })));
}

const exportColumnList = z.array(exportColumnSettingSchema).max(EXPORT_FIELDS.length * 2);

/**
 * How the Applications page exports: the format, and the columns in order. Stored in the
 * database rather than the browser, so every browser (and the Windows app) exports the same way.
 */
export const exportProfileSchema = z.object({
  format: exportFormatSchema.default('xlsx'),
  columns: exportColumnList
    .optional()
    .transform((columns) => (columns && columns.length > 0 ? completeExportColumns(columns) : defaultExportColumns())),
});

/** `columns`, when sent, replaces the stored list as a whole. */
export const exportProfilePatchSchema = z.object({
  format: exportFormatSchema.optional(),
  columns: exportColumnList.optional(),
});

export type ExportProfile = z.output<typeof exportProfileSchema>;

/**
 * A place the user looks for jobs: a job board they browse, or an API an assistant can query.
 * Reference only. JobTrack does not call these itself; they tell an assistant (over MCP) where
 * to search and in what order, and remind the user of the same in Settings.
 */
export const jobSourceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  url: optionalTrimmed(2000),
  /** How to use it: search tips, filters worth setting, what it is good for. */
  notes: optionalTrimmed(2000),
  /** A source switched off is kept for later but not suggested for searching. */
  enabled: z.boolean().default(true),
});

export type JobSource = z.output<typeof jobSourceSchema>;

const jobSourceList = z.array(jobSourceSchema).max(50);

/** What a fresh install starts with, until the lists are first saved. */
export const DEFAULT_JOB_PLATFORMS: JobSource[] = [
  { name: 'Platsbanken', url: 'https://arbetsformedlingen.se/platsbanken/', notes: null, enabled: true },
  { name: 'LinkedIn Jobs', url: 'https://www.linkedin.com/jobs/', notes: null, enabled: true },
  { name: 'Indeed', url: 'https://se.indeed.com/', notes: null, enabled: true },
];

export const DEFAULT_JOB_APIS: JobSource[] = [
  {
    name: 'JobTech Jobsearch',
    url: 'https://jobsearch.api.jobtechdev.se/',
    notes: "Arbetsförmedlingen's open API over every ad in Platsbanken. No key needed for searching.",
    enabled: true,
  },
];

/** Job platforms and APIs, each list best first. */
export const jobSourcesSchema = z.object({
  platforms: jobSourceList.default(() => DEFAULT_JOB_PLATFORMS.map((source) => ({ ...source }))),
  apis: jobSourceList.default(() => DEFAULT_JOB_APIS.map((source) => ({ ...source }))),
});

export type JobSources = z.output<typeof jobSourcesSchema>;

/** Either list, replaced as a whole. A list left out keeps its stored value. */
export const jobSourcesPatchSchema = z.object({
  platforms: jobSourceList.optional(),
  apis: jobSourceList.optional(),
});

/**
 * Automation the user opts into. Both are off (null) until switched on, because each one
 * writes to records the user did not touch.
 */
export const rulesSchema = z.object({
  /** Give a new application a follow-up date this many days after it was applied for. */
  defaultFollowUpDays: z
    .number()
    .int()
    .min(1)
    .max(90)
    .nullish()
    .transform((v) => v ?? null),
  /** Mark an application ghosted after this many days with no status change and nothing planned. */
  autoGhostAfterDays: z
    .number()
    .int()
    .min(14)
    .max(365)
    .nullish()
    .transform((v) => v ?? null),
});

export type Rules = z.output<typeof rulesSchema>;

export const rulesPatchSchema = rulesSchema.partial();

/**
 * How fit points are divided among the parts `scoreFit` (in `./fit.ts`) checks, plus the
 * penalty for an excluded keyword and the cosine range the semantic comparison is stretched
 * across. Tunable rather than hardcoded, so a user who finds title matching too dominant, or
 * the semantic floor too strict, can say so without waiting on a release.
 *
 * Bounded generously rather than tightly: the goal is to stop a typo (an extra zero) from
 * producing a nonsensical score, not to second-guess a deliberate choice like "salary does
 * not matter to me" (0) or "only title matters" (everything else 0).
 */
const weight = z.number().int().min(0).max(100);

/**
 * The plain shape, kept separate from the `refine` below so `.partial()` stays available for
 * the patch schema — Zod drops object methods once a schema is wrapped in `ZodEffects`.
 */
const fitWeightsObjectSchema = z.object({
  title: weight.default(30),
  summary: weight.default(25),
  location: weight.default(15),
  workMode: weight.default(10),
  salary: weight.default(10),
  keywords: weight.default(10),
  /** Taken off the earned share for each excluded keyword found. */
  excludedPenalty: weight.default(40),
  /** Cosine similarity at or below this earns nothing from the summary comparison. */
  semanticFloor: z.number().min(0).max(1).default(0.2),
  /** Cosine similarity at or above this earns full marks from the summary comparison. */
  semanticCeiling: z.number().min(0).max(1).default(0.55),
});

export const fitWeightsSchema = fitWeightsObjectSchema.refine((v) => v.semanticCeiling > v.semanticFloor, {
  message: 'semanticCeiling must be greater than semanticFloor',
  path: ['semanticCeiling'],
});

export type FitWeights = z.output<typeof fitWeightsSchema>;

/**
 * Fields left out keep their stored value, same convention as `rulesPatchSchema`. The
 * semantic-range check only applies once both bounds are known, which `updateFitWeights`
 * (settings.service.ts) guarantees by validating the merged, full document rather than the
 * patch alone.
 */
export const fitWeightsPatchSchema = fitWeightsObjectSchema.partial();

/** LinkedIn's `Connections.csv`, sent as text so the browser and the API parse the same bytes. */
export const linkedInImportSchema = z.object({
  csv: z.string().min(1).max(20_000_000),
});

export type CreateApplicationInput = z.input<typeof createApplicationSchema>;
export type PatchApplicationInput = z.input<typeof patchApplicationSchema>;
export type CreateCompanyInput = z.input<typeof createCompanySchema>;
export type CreateNoteInput = z.input<typeof createNoteSchema>;
export type ChangeStatusInput = z.input<typeof changeStatusSchema>;

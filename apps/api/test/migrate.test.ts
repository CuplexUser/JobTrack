/**
 * A database made by an older version, opened by this one. Real SQLite, since the point is
 * what `ALTER TABLE` does to a table that already holds data.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineSchema } from 'repolayer';
import { loadConfig } from '../src/config.js';
import { createRepos } from '../src/db/create-repos.js';
import type { RepoBundle } from '../src/db/repos.js';
import type { SearchVectorRow } from '../src/db/schema.js';
import { addMissingColumns } from '../src/db/migrate.js';
import { FakeEmbedder } from '../src/search/embedder.js';
import { SearchIndex } from '../src/search/index.js';
import { createOpening, getOpening, updateOpening } from '../src/services/openings.service.js';
import { openingInput } from './support/repos.js';

let directory: string;
let file: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'jobtrack-migrate-'));
  file = join(directory, 'old.db');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const config = () =>
  loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: file, SEMANTIC_SEARCH: 'false' } as NodeJS.ProcessEnv);

/** Take the later columns back out, leaving the table as the previous version made it. */
function downgrade(): void {
  const db = new DatabaseSync(file);
  db.exec('ALTER TABLE job_openings DROP COLUMN deadline_on');
  db.exec('ALTER TABLE job_openings DROP COLUMN withdrawn_on');
  db.exec('ALTER TABLE job_openings DROP COLUMN description');
  db.close();
}

describe('opening a database from before deadlines and ad texts', () => {
  it('adds the columns and keeps every row', async () => {
    let repos = await createRepos(config());
    const { id } = await createOpening(repos, openingInput({ jobTitle: 'Kept', notes: 'My comment' }));
    await repos.close();
    downgrade();

    repos = await createRepos(config());
    try {
      expect(await getOpening(repos, id)).toMatchObject({
        jobTitle: 'Kept',
        notes: 'My comment',
        description: null,
        deadlineOn: null,
        withdrawnOn: null,
      });
      await updateOpening(repos, id, { deadlineOn: '2026-12-31' });
      expect((await getOpening(repos, id))?.deadlineOn).toBe('2026-12-31');
    } finally {
      await repos.close();
    }
  });

  it('is a no-op the second time', async () => {
    (await createRepos(config())).close();
    const repos = await createRepos(config());
    try {
      expect((await repos.jobOpenings.verifyTable()).ok).toBe(true);
    } finally {
      await repos.close();
    }
  });
});

describe('opening a database from before binary vectors', () => {
  async function index(repos: RepoBundle, embedder = new FakeEmbedder()): Promise<SearchIndex> {
    const search = new SearchIndex({ repos, embedder });
    await search.start();
    await search.whenSemanticReady();
    return search;
  }

  it('carries the stored vectors over without recomputing them', async () => {
    let repos = await createRepos(config());
    await createOpening(repos, openingInput());
    await index(repos);
    const [{ vector }] = (await repos.searchVectors.findMany({})) as [SearchVectorRow];
    await repos.close();

    const db = new DatabaseSync(file);
    db.prepare('UPDATE search_vectors SET embedding = ?').run(
      JSON.stringify(Array.from(new Float32Array(vector!.slice().buffer))),
    );
    db.exec('ALTER TABLE search_vectors DROP COLUMN vector_bytes');
    db.close();

    repos = await createRepos(config());
    try {
      const embedder = new FakeEmbedder();
      const embed = vi.spyOn(embedder, 'embed');
      await index(repos, embedder);
      expect(embed).not.toHaveBeenCalled();
      const [row] = await repos.searchVectors.findMany({});
      expect(row).toMatchObject({ embedding: [], vector });
    } finally {
      await repos.close();
    }
  });
});

describe('addMissingColumns', () => {
  const schema = defineSchema({
    id: { type: 'string', primaryKey: true },
    needed: { type: 'string' },
  });

  it('refuses a column that existing rows could not fill', async () => {
    const repo = {
      verifyTable: async () => ({
        table: 'things',
        ok: false,
        findings: [
          { kind: 'missingColumn' as const, severity: 'error' as const, field: 'needed', column: 'needed', message: '' },
        ],
      }),
    };
    await expect(addMissingColumns(config(), 'things', schema, repo)).rejects.toThrow(/things\.needed/);
  });
});

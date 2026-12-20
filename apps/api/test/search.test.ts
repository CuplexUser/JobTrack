import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoBundle } from '../src/db/repos.js';
import { passagesOf, SearchIndex } from '../src/search/index.js';
import { directMatcher, directText, DirectTier } from '../src/search/direct-match.js';
import { DisabledEmbedder, FakeEmbedder } from '../src/search/embedder.js';
import { bytesToVector, readVector, vectorColumns, vectorToBytes } from '../src/search/vector-codec.js';
import { createApplication } from '../src/services/applications.service.js';
import { createNote } from '../src/services/notes.service.js';
import { applicationInput, createMemoryRepos } from './support/repos.js';

let repos: RepoBundle;

beforeEach(async () => {
  repos = createMemoryRepos();
  await createApplication(
    repos,
    applicationInput({ companyName: 'Spotify', jobTitle: 'Backend Engineer', location: 'Stockholm' }),
  );
  await createApplication(
    repos,
    applicationInput({ companyName: 'Figma', jobTitle: 'Product Designer', location: 'Remote' }),
  );
  await createApplication(
    repos,
    applicationInput({ companyName: 'Neo4j', jobTitle: 'Database Engineer', location: 'Malmö' }),
  );
});

describe('SearchIndex', () => {
  it('indexes applications, companies and notes', async () => {
    await createNote(repos, {
      title: 'Interview prep',
      body: 'system design questions',
      targetType: 'standalone',
      targetId: null,
      pinned: false,
    });

    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('engineer');
    expect(outcome.hits.length).toBeGreaterThan(0);

    const noteHit = await search.search('interview prep', { types: ['note'] });
    expect(noteHit.hits[0]?.type).toBe('note');
  });

  it('finds an application by its company name', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('Spotify', { types: ['application'] });
    const rows = await repos.applications.findMany({});
    const spotify = rows.find((r) => r.jobTitle === 'Backend Engineer')!;

    expect(outcome.hits.map((h) => h.entityId)).toContain(spotify.id);
  });

  it('tolerates typos', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('enginer', { types: ['application'] });
    expect(outcome.hits.length).toBeGreaterThan(0);
  });

  it('respects a type filter', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('Spotify', { types: ['company'] });
    expect(outcome.hits.every((h) => h.type === 'company')).toBe(true);
  });

  it('honors the result limit', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('engineer', { limit: 1 });
    expect(outcome.hits).toHaveLength(1);
  });

  it('returns nothing for a blank query', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();
    expect((await search.search('   ')).hits).toEqual([]);
  });

  it('persists embeddings so a restart does not recompute them', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    // Three applications, three companies, no notes.
    const stored = await repos.searchVectors.count();
    expect(stored).toBe(6);

    const vectors = await repos.searchVectors.findMany({});
    expect(vectors[0]!.model).toBe('fake-hash-v1');
    expect(vectors[0]!.dim).toBe(32);
    expect(vectors[0]!.embedding).toEqual([]);
    expect(vectors[0]!.vector?.byteLength).toBe(32 * 4);
  });

  it('reads vectors an earlier version stored as JSON, and rewrites them as bytes', async () => {
    const first = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await first.start();
    await first.whenSemanticReady();
    for (const row of await repos.searchVectors.findMany({})) {
      const { vector } = readVector(row)!;
      await repos.searchVectors.update(row.id, { embedding: Array.from(vector), vector: null });
    }

    const embedder = new FakeEmbedder();
    const embed = vi.spyOn(embedder, 'embed');
    const second = new SearchIndex({ repos, embedder });
    await second.start();
    await second.whenSemanticReady();

    expect(embed).not.toHaveBeenCalled();
    expect(second.semanticReady).toBe(true);
    for (const row of await repos.searchVectors.findMany({})) {
      expect(row.embedding).toEqual([]);
      expect(readVector(row)?.legacy).toBe(false);
    }
  });

  it('recomputes a vector whose stored bytes are not usable', async () => {
    const first = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await first.start();
    await first.whenSemanticReady();
    const [row] = await repos.searchVectors.findMany({});
    await repos.searchVectors.update(row!.id, { vector: new Uint8Array(7) });

    const second = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await second.start();
    await second.whenSemanticReady();
    expect((await repos.searchVectors.findById(row!.id))?.vector?.byteLength).toBe(32 * 4);
  });

  it('drops vectors for documents that no longer exist', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();
    expect(await repos.searchVectors.count()).toBe(6);

    await repos.applications.deleteMany({});
    await search.rebuild();
    await search.start();
    await search.whenSemanticReady();

    // Only the three companies remain.
    expect(await repos.searchVectors.count()).toBe(3);
  });

  it('serves lexical results when no embedder is available', async () => {
    const search = new SearchIndex({ repos, embedder: new DisabledEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('engineer', { types: ['application'] });

    // Degraded but never empty — and the caller is told, so the UI can say so.
    expect(outcome.semanticReady).toBe(false);
    expect(outcome.hits.length).toBeGreaterThan(0);
    expect(outcome.hits.every((h) => h.matchedBy.includes('lexical'))).toBe(true);
  });

  it('reports which retrievers matched', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const outcome = await search.search('backend engineer', { types: ['application'] });
    expect(outcome.semanticReady).toBe(true);
    expect(outcome.hits[0]!.matchedBy.length).toBeGreaterThan(0);
  });

  it('picks up new applications after a rebuild', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    await createApplication(
      repos,
      applicationInput({ companyName: 'Vercel', jobTitle: 'Compiler Engineer' }),
    );

    expect((await search.search('compiler')).hits).toHaveLength(0);
    await search.rebuild();
    expect((await search.search('compiler')).hits.length).toBeGreaterThan(0);
  });
});

describe('direct text matches', () => {
  const doc = (over: Partial<Parameters<typeof directText>[0]>) =>
    directText({ title: '', company: '', location: '', tags: '', body: '', ...over });

  it('puts an exact title first even when the semantic half misses it', async () => {
    const title = 'AI- och automationsutvecklare';
    const exact = await createApplication(repos, applicationInput({ companyName: 'Target', jobTitle: title }));
    for (const company of ['One', 'Two', 'Three']) {
      await createApplication(
        repos,
        applicationInput({ companyName: company, jobTitle: 'AI och automationsingenjör' }),
      );
    }

    // Everything but the exact match sits right next to the query.
    const embedder = new FakeEmbedder();
    vi.spyOn(embedder, 'embed').mockImplementation(async (texts) =>
      texts.map((text) => Float32Array.from(text.includes('Target') ? [0, 1] : [1, 0])),
    );
    const search = new SearchIndex({ repos, embedder });
    await search.start();
    await search.whenSemanticReady();

    const { hits } = await search.search(title.toLowerCase(), { types: ['application'] });
    expect(hits[0]).toMatchObject({ entityId: exact.id, matchedBy: ['lexical'] });
    expect(hits.length).toBeGreaterThan(1);
  });

  it('ranks by how directly the text matches', () => {
    const tier = directMatcher('utvecklare');
    expect(tier(doc({ title: 'Utvecklare' }))).toBe(DirectTier.Exact);
    expect(tier(doc({ title: '.NET-utvecklare, Malmö' }))).toBe(DirectTier.Phrase);
    expect(tier(doc({ title: 'Utvecklaren' }))).toBe(DirectTier.PhraseStart);
    expect(tier(doc({ title: 'Systemutvecklare' }))).toBe(DirectTier.Compound);
    expect(tier(doc({ title: 'Developer', tags: 'utvecklare' }))).toBe(DirectTier.AllWords);
    expect(tier(doc({ title: 'Developer', body: 'Vi söker en utvecklare.' }))).toBe(DirectTier.Body);
    expect(tier(doc({ title: 'Developer' }))).toBeNull();
  });

  it('matches words spread over the title, company and location', () => {
    const app = doc({ title: 'Backend Engineer', company: 'Spotify', location: 'Malmö' });
    expect(directMatcher('spotify backend')(app)).toBe(DirectTier.AllWords);
    expect(directMatcher('backend malmo')(app)).toBe(DirectTier.AllWords);
    expect(directMatcher('klarna backend')(app)).toBeNull();
  });

  it('does not match short queries inside words, or C# on the letter C', () => {
    expect(directMatcher('ai')(doc({ title: 'Maintenance' }))).toBeNull();
    expect(directMatcher('C#')(doc({ title: 'Cloud Engineer' }))).toBeNull();
    expect(directMatcher('C#')(doc({ title: 'C#/.NET Developer' }))).toBe(DirectTier.Phrase);
    expect(directMatcher('-')(doc({ title: 'Anything' }))).toBeNull();
  });
});

describe('similarityTo', () => {
  it('scores a query against specific applications', async () => {
    const search = new SearchIndex({ repos, embedder: new FakeEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const rows = await repos.applications.findMany({});
    const scores = await search.similarityTo('Backend Engineer at Spotify', rows.map((r) => r.id));

    expect(scores.size).toBe(3);
    for (const value of scores.values()) {
      expect(value).toBeGreaterThanOrEqual(-1);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('returns nothing when semantic search is unavailable', async () => {
    const search = new SearchIndex({ repos, embedder: new DisabledEmbedder() });
    await search.start();
    await search.whenSemanticReady();

    const rows = await repos.applications.findMany({});
    expect((await search.similarityTo('anything', rows.map((r) => r.id))).size).toBe(0);
  });
});

describe('vector codec', () => {
  it('round-trips a vector exactly, from any offset into a buffer', () => {
    const vector = Float32Array.from([0, 1, -0.5, 1 / 3, 1e-30]);
    const bytes = vectorToBytes(vector);
    expect(bytesToVector(bytes)).toEqual(vector);

    // Drivers hand back views into a larger buffer, at offsets a Float32Array cannot start on.
    const shifted = new Uint8Array(bytes.length + 1);
    shifted.set(bytes, 1);
    expect(bytesToVector(shifted.subarray(1))).toEqual(vector);
  });

  it('trusts the JSON array over bytes, since only an older version writes one', () => {
    const row = { ...vectorColumns(Float32Array.from([1, 2])), embedding: [3, 4] };
    expect(readVector(row)).toEqual({ vector: Float32Array.from([3, 4]), legacy: true });
  });
});

describe('FakeEmbedder', () => {
  it('is deterministic', async () => {
    const embedder = new FakeEmbedder();
    const [a] = await embedder.embed(['backend engineer']);
    const [b] = await embedder.embed(['backend engineer']);
    expect(Array.from(a!)).toEqual(Array.from(b!));
  });

  it('gives related text more overlap than unrelated text', async () => {
    const embedder = new FakeEmbedder();
    const [base, related, unrelated] = await embedder.embed([
      'backend engineer',
      'senior backend engineer',
      'graphic designer illustrator',
    ]);

    const dot = (x: Float32Array, y: Float32Array) =>
      x.reduce((sum, value, index) => sum + value * (y[index] ?? 0), 0);

    expect(dot(base!, related!)).toBeGreaterThan(dot(base!, unrelated!));
  });
});

describe('similarityBetween', () => {
  const index = () => new SearchIndex({ repos, embedder: new FakeEmbedder(512) });

  it('splits long text at spaces and keeps every word', () => {
    const text = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    const passages = passagesOf(text);
    expect(passages.length).toBeGreaterThan(2);
    expect(Math.max(...passages.map((one) => one.length))).toBeLessThanOrEqual(480);
    expect(passages.join(' ')).toBe(text);
    expect(passagesOf('x'.repeat(1000)).join('')).toBe('x'.repeat(1000));
    expect(passagesOf('  ')).toEqual([]);
  });

  it('finds the matching part of a long ad instead of averaging it away', async () => {
    const profile = 'dotnet react azure typescript developer';
    const filler = Array.from({ length: 400 }, (_, i) => `benefit${i}`).join(' ');
    const match = Array.from({ length: 30 }, () => profile).join(' ');
    const [long, short, unrelated] = (await index().similarityBetween(profile, [
      `${match} ${filler}`,
      profile,
      filler,
    ]))!;
    expect(short).toBeCloseTo(1);
    expect(long).toBeGreaterThan(0.8);
    expect(unrelated).toBeLessThan(0.3);
  });

  it('has nothing to compare without a query', async () => {
    expect(await index().similarityBetween(' ', ['anything'])).toBeNull();
  });
});

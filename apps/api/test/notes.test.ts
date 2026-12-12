import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { notePageQuerySchema } from '@jobtrack/shared';
import { buildApp } from '../src/app.js';
import type { Deps } from '../src/deps.js';
import { createNote, pageNotes } from '../src/services/notes.service.js';
import { createApplication } from '../src/services/applications.service.js';
import { applicationInput, testDeps } from './support/repos.js';

let deps: Deps;

beforeEach(() => {
  deps = testDeps();
});

/**
 * Notes "Note 1" to "Note n", created in that order, so the newest is listed first. Every
 * third one mentions salary, for searches.
 */
async function seedNotes(count: number): Promise<void> {
  for (let i = 1; i <= count; i++) {
    const body = i % 3 === 0 ? 'Salary range discussed' : '';
    await createNote(deps.repos, { title: `Note ${i}`, body, targetType: 'standalone', targetId: null, pinned: false });
    // Distinct update times, so the order is the creation order.
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const query = (input: Record<string, unknown> = {}) => notePageQuerySchema.parse(input);

describe('pageNotes', () => {
  it('pages through every note, pinned first, then newest first', async () => {
    await seedNotes(5);
    await createNote(deps.repos, { title: 'Pinned', body: '', targetType: 'standalone', targetId: null, pinned: true });

    const first = await pageNotes(deps.repos, query({ limit: 4 }));
    expect(first.notes.map((n) => n.title)).toEqual(['Pinned', 'Note 5', 'Note 4', 'Note 3']);
    expect(first).toMatchObject({ total: 6, hasMore: true, cursor: '4' });

    const second = await pageNotes(deps.repos, query({ limit: 4, cursor: first.cursor }));
    expect(second.notes.map((n) => n.title)).toEqual(['Note 2', 'Note 1']);
    expect(second).toMatchObject({ total: 6, hasMore: false, cursor: null });
  });

  it('searches every note, not only the first page, including what a note is attached to', async () => {
    await seedNotes(30);
    const application = await createApplication(deps.repos, applicationInput({ jobTitle: 'Platform Engineer' }));
    await createNote(deps.repos, {
      title: 'Prep',
      body: 'Ask about on-call',
      targetType: 'application',
      targetId: application.id,
      pinned: false,
    });

    // Notes 3, 6, ... 30: ten matches, past the first page of five.
    const first = await pageNotes(deps.repos, query({ q: 'salary', limit: 5 }));
    expect(first.notes.map((n) => n.title)).toEqual(['Note 30', 'Note 27', 'Note 24', 'Note 21', 'Note 18']);
    expect(first).toMatchObject({ total: 10, hasMore: true });
    const second = await pageNotes(deps.repos, query({ q: 'salary', limit: 5, cursor: first.cursor }));
    expect(second.notes.map((n) => n.title)).toEqual(['Note 15', 'Note 12', 'Note 9', 'Note 6', 'Note 3']);
    expect(second.hasMore).toBe(false);

    // Every word has to be there, in any of the fields.
    expect((await pageNotes(deps.repos, query({ q: 'salary note 9' }))).notes.map((n) => n.title)).toEqual(['Note 9']);

    const byLabel = await pageNotes(deps.repos, query({ q: 'platform' }));
    expect(byLabel.notes.map((n) => n.title)).toEqual(['Prep']);
    expect(byLabel.notes[0]?.targetLabel).toBe('Platform Engineer');

    const byBody = await pageNotes(deps.repos, query({ q: 'ON-CALL' }));
    expect(byBody.total).toBe(1);
  });

  it('keeps to one kind of note', async () => {
    await seedNotes(2);
    const application = await createApplication(deps.repos, applicationInput());
    await createNote(deps.repos, { title: 'Linked', body: '', targetType: 'application', targetId: application.id, pinned: false });

    const page = await pageNotes(deps.repos, query({ targetType: 'application' }));
    expect(page.notes.map((n) => n.title)).toEqual(['Linked']);
    expect(page.total).toBe(1);
  });
});

describe('GET /api/notes/page', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp(deps);
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers with a page and where the next one starts', async () => {
    await seedNotes(3);
    const response = await app.inject({ method: 'GET', url: '/api/notes/page?limit=2' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.notes).toHaveLength(2);
    expect(body).toMatchObject({ total: 3, hasMore: true, cursor: '2' });
  });

  it('leaves the whole list at /api/notes as it was', async () => {
    await seedNotes(3);
    const body = (await app.inject({ method: 'GET', url: '/api/notes' })).json();
    expect(Object.keys(body)).toEqual(['notes']);
    expect(body.notes).toHaveLength(3);
  });
});

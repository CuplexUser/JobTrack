import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Deps } from '../src/deps.js';
import {
  coverLetterTargetIds,
  deleteCoverLetter,
  findCoverLetter,
  getCoverLetter,
  saveCoverLetter,
} from '../src/services/cover-letters.service.js';
import { convertOpening, createOpening, deleteOpening } from '../src/services/openings.service.js';
import { createApplication, deleteApplication } from '../src/services/applications.service.js';
import { fitOpening } from '../src/services/fit.service.js';
import { updateProfile } from '../src/services/settings.service.js';
import { applicationInput, openingInput, testDeps } from './support/repos.js';

let deps: Deps;

beforeEach(() => {
  deps = testDeps();
});

describe('cover letters', () => {
  it('saves a letter for an opening and reads it back', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    const saved = await saveCoverLetter(deps.repos, 'opening', opening.id, 'Dear team,\n\nHire me.');
    expect(saved).toMatchObject({ targetType: 'opening', targetId: opening.id, body: 'Dear team,\n\nHire me.' });
    expect(await getCoverLetter(deps.repos, 'opening', opening.id)).toEqual(saved);
  });

  it('keeps one letter per target: a second save replaces the first', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    const first = await saveCoverLetter(deps.repos, 'opening', opening.id, 'First draft');
    const second = await saveCoverLetter(deps.repos, 'opening', opening.id, 'Second draft');
    expect(second?.id).toBe(first?.id);
    expect(await deps.repos.coverLetters.count()).toBe(1);
    expect((await getCoverLetter(deps.repos, 'opening', opening.id))?.body).toBe('Second draft');
  });

  it('refuses a target that does not exist', async () => {
    expect(await saveCoverLetter(deps.repos, 'opening', 'missing', 'Hello')).toBeNull();
    expect(await saveCoverLetter(deps.repos, 'application', 'missing', 'Hello')).toBeNull();
    expect(await deps.repos.coverLetters.count()).toBe(0);
  });

  it('tells a missing target apart from a missing letter', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    expect(await findCoverLetter(deps.repos, 'opening', opening.id)).toEqual({ found: true, coverLetter: null });
    expect(await findCoverLetter(deps.repos, 'opening', 'missing')).toEqual({ found: false, coverLetter: null });
  });

  it('deletes a letter', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    await saveCoverLetter(deps.repos, 'opening', opening.id, 'Hello');
    expect(await deleteCoverLetter(deps.repos, 'opening', opening.id)).toBe(true);
    expect(await deleteCoverLetter(deps.repos, 'opening', opening.id)).toBe(false);
    expect(await getCoverLetter(deps.repos, 'opening', opening.id)).toBeNull();
  });

  it('reports which openings have a letter', async () => {
    const withLetter = await createOpening(deps.repos, openingInput({ jobTitle: 'A' }));
    const without = await createOpening(deps.repos, openingInput({ jobTitle: 'B' }));
    await saveCoverLetter(deps.repos, 'opening', withLetter.id, 'Hello');
    const ids = await coverLetterTargetIds(deps.repos, 'opening', [withLetter.id, without.id]);
    expect([...ids]).toEqual([withLetter.id]);
  });

  it('moves the letter to the application when the opening is converted', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    await saveCoverLetter(deps.repos, 'opening', opening.id, 'The letter I sent');
    const application = await convertOpening(deps.repos, opening.id, {});
    expect(await getCoverLetter(deps.repos, 'opening', opening.id)).toBeNull();
    expect((await getCoverLetter(deps.repos, 'application', application!.id))?.body).toBe('The letter I sent');
  });

  it('removes the letter with its opening', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    await saveCoverLetter(deps.repos, 'opening', opening.id, 'Hello');
    await deleteOpening(deps.repos, opening.id);
    expect(await deps.repos.coverLetters.count()).toBe(0);
  });

  it('removes the letter with its application', async () => {
    const application = await createApplication(deps.repos, applicationInput());
    await saveCoverLetter(deps.repos, 'application', application.id, 'Hello');
    await deleteApplication(deps.repos, application.id);
    expect(await deps.repos.coverLetters.count()).toBe(0);
  });

  it('leaves the stored fit score alone when a letter is saved', async () => {
    await updateProfile(deps.repos, { targetTitles: ['Backend Engineer'] });
    const opening = await createOpening(deps.repos, openingInput());
    await fitOpening(deps.repos, deps.search, opening);
    const before = await deps.repos.fitScores.findOne({ where: { openingId: opening.id } });

    await saveCoverLetter(deps.repos, 'opening', opening.id, 'Hello');
    const app = await buildApp(deps);
    try {
      await app.inject({ method: 'GET', url: '/api/openings' });
    } finally {
      await app.close();
    }

    // The fingerprint is what decides staleness. (The row itself may still be rewritten here:
    // a score made without a profile summary is redone once the embedder is ready.)
    const after = await deps.repos.fitScores.findOne({ where: { openingId: opening.id } });
    expect(after?.fingerprint).toBe(before?.fingerprint);
    // A hash, not the profile and posting it was made from.
    expect(after?.fingerprint).toMatch(/^[0-9a-f]{16}:[0-9a-f]{16}$/);
  });
});

describe('cover letter routes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp(deps);
  });

  afterEach(async () => {
    await app.close();
  });

  it('writes, reads and deletes an opening letter', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    const url = `/api/openings/${opening.id}/cover-letter`;

    expect((await app.inject({ method: 'GET', url })).json()).toEqual({ coverLetter: null });

    const put = await app.inject({ method: 'PUT', url, payload: { body: '  Dear team,\n\nHire me.  ' } });
    expect(put.statusCode).toBe(200);
    expect(put.json().coverLetter.body).toBe('Dear team,\n\nHire me.');

    expect((await app.inject({ method: 'GET', url })).json().coverLetter.body).toBe('Dear team,\n\nHire me.');

    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url })).json()).toEqual({ coverLetter: null });
  });

  it('serves application letters too', async () => {
    const application = await createApplication(deps.repos, applicationInput());
    const url = `/api/applications/${application.id}/cover-letter`;
    await app.inject({ method: 'PUT', url, payload: { body: 'Sent' } });
    expect((await app.inject({ method: 'GET', url })).json().coverLetter.body).toBe('Sent');
  });

  it('answers 404 for a target that does not exist', async () => {
    const get = await app.inject({ method: 'GET', url: '/api/openings/missing/cover-letter' });
    expect(get.statusCode).toBe(404);
    const put = await app.inject({ method: 'PUT', url: '/api/openings/missing/cover-letter', payload: { body: 'Hi' } });
    expect(put.statusCode).toBe(404);
  });

  it('rejects an empty letter', async () => {
    const opening = await createOpening(deps.repos, openingInput());
    const put = await app.inject({
      method: 'PUT',
      url: `/api/openings/${opening.id}/cover-letter`,
      payload: { body: '   ' },
    });
    expect(put.statusCode).toBe(400);
  });

  it('marks which openings in the list have a letter', async () => {
    const withLetter = await createOpening(deps.repos, openingInput({ jobTitle: 'A' }));
    await createOpening(deps.repos, openingInput({ jobTitle: 'B' }));
    await saveCoverLetter(deps.repos, 'opening', withLetter.id, 'Hello');

    const response = await app.inject({ method: 'GET', url: '/api/openings' });
    const flags = Object.fromEntries(
      response.json().openings.map((o: { jobTitle: string; hasCoverLetter: boolean }) => [o.jobTitle, o.hasCoverLetter]),
    );
    expect(flags).toEqual({ A: true, B: false });
  });
});

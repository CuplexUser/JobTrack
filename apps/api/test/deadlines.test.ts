import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { todayDateOnly } from '@jobtrack/shared';
import { buildApp } from '../src/app.js';
import type { Deps } from '../src/deps.js';
import { checkDeadlines, readDeadlinesFromNotesOnce } from '../src/services/deadlines.service.js';
import { rankOpenings } from '../src/services/fit.service.js';
import { createOpening, getOpening, updateOpening } from '../src/services/openings.service.js';
import { openingInput, testDeps } from './support/repos.js';

let deps: Deps;

beforeEach(() => {
  deps = testDeps();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const adUrl = (id: string) => `https://arbetsformedlingen.se/platsbanken/annonser/${id}`;
const gone = { status: 404, body: { message: 'Ad not found. You have requested this URI' } };

/** Answer each ad id with a canned response; an id not listed cannot be reached. */
function stubAds(ads: Record<string, { status?: number; body: unknown }>) {
  const spy = vi.fn(async (url: string | URL) => {
    const ad = ads[String(url).split('/').pop()!];
    if (!ad) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(ad.body), { status: ad.status ?? 200 });
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('checkDeadlines', () => {
  it('fills in a missing deadline and replaces one that was extended', async () => {
    const missing = await createOpening(deps.repos, openingInput({ jobTitle: 'A', jobUrl: adUrl('1') }));
    const extended = await createOpening(
      deps.repos,
      openingInput({ jobTitle: 'B', jobUrl: adUrl('2'), deadlineOn: '2026-12-01' }),
    );
    stubAds({
      1: { body: { application_deadline: '2027-02-27T23:59:59' } },
      2: { body: { application_deadline: '2027-01-15T23:59:59' } },
    });

    expect(await checkDeadlines(deps.repos)).toEqual({ checked: 2, updated: 2, withdrawn: 0, described: 0, failed: 0 });
    expect((await getOpening(deps.repos, missing.id))?.deadlineOn).toBe('2027-02-27');
    expect((await getOpening(deps.repos, extended.id))?.deadlineOn).toBe('2027-01-15');
    expect(await checkDeadlines(deps.repos)).toMatchObject({ updated: 0 });
  });

  it('marks an ad that is gone as withdrawn, and unmarks one that is back', async () => {
    const { id } = await createOpening(deps.repos, openingInput({ jobUrl: adUrl('1') }));
    stubAds({ 1: gone });
    expect(await checkDeadlines(deps.repos)).toMatchObject({ withdrawn: 1 });
    expect((await getOpening(deps.repos, id))?.withdrawnOn).toBe(todayDateOnly());
    expect(await checkDeadlines(deps.repos)).toMatchObject({ withdrawn: 0 });

    stubAds({ 1: { body: { removed: false } } });
    await checkDeadlines(deps.repos);
    expect((await getOpening(deps.repos, id))?.withdrawnOn).toBeNull();
  });

  it('learns nothing from an ad it could not read', async () => {
    const { id } = await createOpening(
      deps.repos,
      openingInput({ jobUrl: adUrl('1'), deadlineOn: '2026-12-20' }),
    );
    // A 404 that is not the API's own answer, such as a moved endpoint.
    stubAds({ 1: { status: 404, body: { error: 'no such route' } } });
    expect(await checkDeadlines(deps.repos)).toMatchObject({ checked: 0, failed: 1 });
    stubAds({});
    expect(await checkDeadlines(deps.repos)).toMatchObject({ checked: 0, failed: 1 });
    expect(await getOpening(deps.repos, id)).toMatchObject({ deadlineOn: '2026-12-20', withdrawnOn: null });
  });

  it('keeps a stored deadline when the ad states none', async () => {
    const { id } = await createOpening(deps.repos, openingInput({ jobUrl: adUrl('1'), deadlineOn: '2026-12-20' }));
    stubAds({ 1: { body: { application_deadline: null } } });
    expect(await checkDeadlines(deps.repos)).toMatchObject({ checked: 1, updated: 0 });
    expect((await getOpening(deps.repos, id))?.deadlineOn).toBe('2026-12-20');
  });

  it('asks only about active openings with a Platsbanken link', async () => {
    await createOpening(deps.repos, openingInput({ jobTitle: 'Elsewhere', jobUrl: 'https://jobs.example.com/1' }));
    const archived = await createOpening(deps.repos, openingInput({ jobTitle: 'Archived', jobUrl: adUrl('1') }));
    await updateOpening(deps.repos, archived.id, { archived: true });
    const spy = stubAds({});
    expect(await checkDeadlines(deps.repos)).toEqual({ checked: 0, updated: 0, withdrawn: 0, described: 0, failed: 0 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('reads a missing deadline from the notes of an opening with no ad to look up', async () => {
    const { id } = await createOpening(deps.repos, openingInput({ jobUrl: 'https://jobs.example.com/1' }));
    // Saved before the notes said anything, as openings from before deadlines were kept are.
    await deps.repos.jobOpenings.update(id, { notes: 'Sista ansökningsdag 2027-01-18.' } as never);
    const spy = stubAds({});

    expect(await checkDeadlines(deps.repos)).toEqual({ checked: 0, updated: 1, withdrawn: 0, described: 0, failed: 0 });
    expect(spy).not.toHaveBeenCalled();
    expect((await getOpening(deps.repos, id))?.deadlineOn).toBe('2027-01-18');
  });

  it('counts an opening once when the notes and then its ad both change the deadline', async () => {
    const { id } = await createOpening(deps.repos, openingInput({ jobUrl: adUrl('1') }));
    await deps.repos.jobOpenings.update(id, { notes: 'Sista ansökningsdag 2027-01-18.' } as never);
    stubAds({ 1: { body: { application_deadline: '2027-01-25' } } });
    expect(await checkDeadlines(deps.repos)).toMatchObject({ checked: 1, updated: 1 });
    expect((await getOpening(deps.repos, id))?.deadlineOn).toBe('2027-01-25');
  });

  it("adds the ad's text to an opening saved without it, and leaves the notes alone", async () => {
    const bare = await createOpening(deps.repos, openingInput({ jobTitle: 'A', jobUrl: adUrl('1'), notes: 'Short commute' }));
    const full = await createOpening(deps.repos, openingInput({ jobTitle: 'B', jobUrl: adUrl('2'), description: 'Mine' }));
    // Captured before the ad had a field of its own.
    const old = await createOpening(deps.repos, openingInput({ jobTitle: 'C', jobUrl: adUrl('3'), notes: 'You will write Kotlin.' }));
    const ad = { body: { description: { text: 'You will write Kotlin.' } } };
    stubAds({ 1: ad, 2: ad, 3: ad });

    expect(await checkDeadlines(deps.repos)).toMatchObject({ described: 2, updated: 0 });
    expect(await getOpening(deps.repos, bare.id)).toMatchObject({ description: 'You will write Kotlin.', notes: 'Short commute' });
    expect(await getOpening(deps.repos, full.id)).toMatchObject({ description: 'Mine' });
    expect(await getOpening(deps.repos, old.id)).toMatchObject({ description: 'You will write Kotlin.', notes: null });
    expect(await checkDeadlines(deps.repos)).toMatchObject({ described: 0 });
  });

  it('gives up when the API is down rather than trying every ad', async () => {
    for (let i = 0; i < 12; i += 1) {
      await createOpening(deps.repos, openingInput({ jobTitle: `Role ${i}`, jobUrl: adUrl(String(i)) }));
    }
    const spy = stubAds({});
    expect(await checkDeadlines(deps.repos)).toMatchObject({ checked: 0, failed: 12 });
    expect(spy).toHaveBeenCalledTimes(5);
  });
});

describe('a deadline stated in the notes', () => {
  it('is saved with a new opening that sets none', async () => {
    const opening = await createOpening(deps.repos, openingInput({ notes: 'Sista ansökningsdag 2027-01-18.' }));
    expect(opening.deadlineOn).toBe('2027-01-18');
    const set = await createOpening(
      deps.repos,
      openingInput({ jobTitle: 'Set', notes: 'Sista ansökningsdag 2027-01-18.', deadlineOn: '2027-01-20' }),
    );
    expect(set.deadlineOn).toBe('2027-01-20');
  });

  it('is read from the ad as well, but not again when only the notes change', async () => {
    const { id, deadlineOn } = await createOpening(deps.repos, openingInput({ description: 'Sista ansökningsdag 2027-01-18.' }));
    expect(deadlineOn).toBe('2027-01-18');
    await updateOpening(deps.repos, id, { deadlineOn: null });
    expect((await updateOpening(deps.repos, id, { notes: 'x' }))?.deadlineOn).toBeNull();
  });

  it('fills in a missing deadline when the notes change, but not one the edit clears', async () => {
    const { id } = await createOpening(deps.repos, openingInput({ notes: 'Nothing yet.' }));
    // The form sends the empty date along with the notes.
    const edited = await updateOpening(deps.repos, id, { notes: 'Apply by 13 December 2099.', deadlineOn: null });
    expect(edited?.deadlineOn).toBe('2099-12-13');

    const cleared = await updateOpening(deps.repos, id, { notes: 'Apply by 13 December 2099!', deadlineOn: null });
    expect(cleared?.deadlineOn).toBeNull();
  });

  it('is read for older openings once, so a deadline cleared afterwards stays cleared', async () => {
    const { id } = await createOpening(deps.repos, openingInput());
    await deps.repos.jobOpenings.update(id, { notes: 'Sista ansökningsdag 2027-01-18.' } as never);

    expect(await readDeadlinesFromNotesOnce(deps.repos)).toBe(1);
    expect((await getOpening(deps.repos, id))?.deadlineOn).toBe('2027-01-18');

    await updateOpening(deps.repos, id, { deadlineOn: null });
    expect(await readDeadlinesFromNotesOnce(deps.repos)).toBe(0);
    expect((await getOpening(deps.repos, id))?.deadlineOn).toBeNull();
  });
});

describe('a withdrawn opening', () => {
  async function withdrawn() {
    const opening = await createOpening(deps.repos, openingInput({ jobUrl: adUrl('1'), deadlineOn: '2026-12-20' }));
    stubAds({ 1: gone });
    await checkDeadlines(deps.repos);
    return opening.id;
  }

  it('is no longer withdrawn once its link or deadline changes', async () => {
    const id = await withdrawn();
    expect((await updateOpening(deps.repos, id, { deadlineOn: '2027-01-31' }))?.withdrawnOn).toBeNull();
  });

  it('stays withdrawn through an edit that resends both unchanged, as the form does', async () => {
    const id = await withdrawn();
    const edited = await updateOpening(deps.repos, id, { jobUrl: adUrl('1'), deadlineOn: '2026-12-20', notes: 'x' });
    expect(edited?.withdrawnOn).not.toBeNull();
  });
});

describe('sorting by deadline', () => {
  it('works without a profile', async () => {
    await createOpening(deps.repos, openingInput({ jobTitle: 'Later', deadlineOn: '2099-06-01' }));
    await createOpening(deps.repos, openingInput({ jobTitle: 'Sooner', deadlineOn: '2099-01-01' }));
    await createOpening(deps.repos, openingInput({ jobTitle: 'Unknown' }));
    const ranked = await rankOpenings(deps.repos, deps.search, { sort: 'deadline' });
    expect(ranked.map((o) => o.jobTitle)).toEqual(['Sooner', 'Later', 'Unknown']);
  });
});

describe('over HTTP', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp(deps);
  });

  afterEach(async () => {
    await app.close();
  });

  it('carries a deadline through clipping, editing and clearing', async () => {
    const clipped = await app.inject({
      method: 'POST',
      url: '/api/ingest/clip',
      headers: { authorization: 'Bearer test-token' },
      payload: { companyName: 'Axis', jobTitle: 'Developer', deadlineOn: '2027-01-10' },
    });
    expect(clipped.statusCode).toBe(201);
    const { id, deadlineOn } = clipped.json().opening;
    expect(deadlineOn).toBe('2027-01-10');

    const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/openings/${id}`, payload });
    expect((await patch({ notes: 'x' })).json().deadlineOn).toBe('2027-01-10');
    expect((await patch({ deadlineOn: null })).json().deadlineOn).toBeNull();
  });

  it('runs the check', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/openings/check-deadlines' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ checked: 0, updated: 0, withdrawn: 0, described: 0, failed: 0 });
  });
});

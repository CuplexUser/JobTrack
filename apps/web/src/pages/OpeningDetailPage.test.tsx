import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { App as AntApp } from 'antd';
import type { CoverLetter, RankedOpening } from '@jobtrack/shared';
import i18n from '../i18n.js';
import { OpeningDetailPage } from './OpeningDetailPage.js';

const api = vi.hoisted(() => ({
  getOpening: vi.fn(),
  updateOpening: vi.fn(),
  getCoverLetter: vi.fn(),
  saveCoverLetter: vi.fn(),
  suggestCompanies: vi.fn(),
}));
vi.mock('../api/index.js', () => ({ api }));

const opening = {
  id: 'opening-1',
  companyId: 'company-1',
  company: { id: 'company-1', name: 'Acme' },
  jobTitle: 'Backend Engineer',
  jobUrl: null,
  location: 'Lund',
  workMode: 'hybrid',
  sourceName: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  description: 'You will write Kotlin.',
  notes: 'Short commute',
  savedOn: '2026-12-01',
  deadlineOn: null,
  withdrawnOn: null,
  archived: false,
  convertedApplicationId: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  fit: null,
} as unknown as RankedOpening;

const letter = { id: 'l', targetType: 'opening', targetId: 'opening-1', body: 'Dear Acme' } as CoverLetter;

function renderPage(state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AntApp>
        <MemoryRouter initialEntries={[{ pathname: '/openings/opening-1', state }]}>
          <Routes>
            <Route path="/openings/:id" element={<OpeningDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AntApp>
    </QueryClientProvider>,
  );
}

/** The first render of the whole page is slow enough to pass the default second on a busy machine. */
const SLOW = { timeout: 5000 };

const loaded = () => screen.findByText('Dear Acme', undefined, SLOW);

const card = (id: string) => within(document.getElementById(id)!);

async function editFrom(user: ReturnType<typeof userEvent.setup>, id: string): Promise<void> {
  await loaded();
  await user.click(card(id).getByRole('button', { name: /Edit/ }));
}

// Typing into a page this size takes seconds when the whole suite runs at once.
vi.setConfig({ testTimeout: 20_000 });

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.clearAllMocks();
  api.getOpening.mockResolvedValue(opening);
  api.getCoverLetter.mockResolvedValue({ coverLetter: letter });
  api.suggestCompanies.mockResolvedValue({ companies: [] });
  api.updateOpening.mockImplementation(async (_id: string, body: object) => ({ ...opening, ...body }));
  api.saveCoverLetter.mockImplementation(async (_type: string, _id: string, body: string) => ({
    coverLetter: { ...letter, body },
  }));
});

afterEach(() => {
  cleanup();
});

describe('OpeningDetailPage', () => {
  it('shows the ad and the notes apart', async () => {
    renderPage();
    await loaded();
    expect(card('opening-description').getByText('You will write Kotlin.')).toBeTruthy();
    expect(card('opening-notes').getByText('Short commute')).toBeTruthy();
  });

  it('opens every field from one card, and saves only what changed with one button', async () => {
    const user = userEvent.setup();
    renderPage();
    await editFrom(user, 'opening-notes');

    const notes = screen.getByRole('textbox', { name: 'Notes' });
    expect(document.activeElement).toBe(notes);
    expect(screen.getByRole('textbox', { name: 'Job ad' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /Job title/ })).toBeTruthy();
    const save = screen.getByRole('button', { name: /Save changes/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    await user.type(notes, '!');
    await user.type(screen.getByRole('textbox', { name: 'Cover letter' }), ' team');
    await user.click(save);

    await waitFor(() => expect(api.saveCoverLetter).toHaveBeenCalledWith('opening', 'opening-1', 'Dear Acme team'));
    expect(api.updateOpening).toHaveBeenCalledTimes(1);
    expect(api.updateOpening).toHaveBeenCalledWith('opening-1', { notes: 'Short commute!' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Notes' })).toBeNull());
  });

  it('leaves the opening alone when only the letter changed', async () => {
    const user = userEvent.setup();
    renderPage();
    await editFrom(user, 'cover-letter');
    await user.type(screen.getByRole('textbox', { name: 'Cover letter' }), '!');
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(api.saveCoverLetter).toHaveBeenCalled());
    expect(api.updateOpening).not.toHaveBeenCalled();
  });

  it('stays in the editor when a part fails, and sends only that part again', async () => {
    const user = userEvent.setup();
    api.saveCoverLetter.mockRejectedValueOnce(new Error('Offline'));
    renderPage();
    await editFrom(user, 'opening-notes');
    await user.type(screen.getByRole('textbox', { name: 'Notes' }), '!');
    await user.type(screen.getByRole('textbox', { name: 'Cover letter' }), '!');
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    expect(await screen.findByText('Offline')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(api.saveCoverLetter).toHaveBeenCalledTimes(2));
    expect(api.updateOpening).toHaveBeenCalledTimes(1);
  });

  it('asks before Cancel throws edits away', async () => {
    const user = userEvent.setup();
    renderPage();
    await editFrom(user, 'opening-notes');
    await user.type(screen.getByRole('textbox', { name: 'Notes' }), '!');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('textbox', { name: 'Notes' })).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Notes' })).toBeNull());
    expect(card('opening-notes').getByText('Short commute')).toBeTruthy();
    expect(api.updateOpening).not.toHaveBeenCalled();
  });

  it('starts in the editor when the list asks for it', async () => {
    renderPage({ edit: true });
    expect(await screen.findByRole('textbox', { name: 'Notes' }, SLOW)).toBeTruthy();
  });
});

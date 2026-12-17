import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { App as AntApp } from 'antd';
import type { CoverLetter, JobApplicationDetail, Note } from '@jobtrack/shared';
import i18n from '../i18n.js';
import { ApplicationDetailPage } from './ApplicationDetailPage.js';

const api = vi.hoisted(() => ({
  getApplication: vi.fn(),
  updateApplication: vi.fn(),
  updateNote: vi.fn(),
  getCoverLetter: vi.fn(),
  saveCoverLetter: vi.fn(),
  suggestCompanies: vi.fn(),
  checkDuplicates: vi.fn(),
  listTags: vi.fn(),
}));
vi.mock('../api/index.js', () => ({ api }));
// Has queries of its own that this page's editing does not touch.
vi.mock('../components/PeopleCard.js', () => ({ ApplicationPeopleCard: () => null }));

const note = (id: string, title: string, body: string) =>
  ({ id, title, body, pinned: false, targetType: 'application', targetId: 'app-1' }) as Note;

const application = {
  id: 'app-1',
  companyId: 'company-1',
  company: { id: 'company-1', name: 'Acme' },
  jobTitle: 'Backend Engineer',
  appliedOn: '2026-12-01',
  status: 'applied',
  jobUrl: null,
  location: 'Lund',
  workMode: 'hybrid',
  sourceName: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  followUpOn: null,
  archived: false,
  tags: [{ id: 't', name: 'fintech' }],
  noteCount: 2,
  notes: [note('note-a', 'Call', 'Went well'), note('note-b', 'Job ad', 'You will write Kotlin.')],
  statusEvents: [],
} as unknown as JobApplicationDetail;

const letter = { id: 'l', targetType: 'application', targetId: 'app-1', body: 'Dear Acme' } as CoverLetter;

/** The first render of the whole page is slow enough to pass the default second on a busy machine. */
const SLOW = { timeout: 5000 };

async function renderPage(): Promise<void> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AntApp>
        <MemoryRouter initialEntries={['/applications/app-1']}>
          <Routes>
            <Route path="/applications/:id" element={<ApplicationDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AntApp>
    </QueryClientProvider>,
  );
  await screen.findByText('Dear Acme', undefined, SLOW);
}

const editNote = (title: string) =>
  within(screen.getByText(title).closest<HTMLElement>('.ant-list-item')!).getByRole('button', { name: 'Edit' });

const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /Save changes/ });

// Typing into a page this size takes seconds when the whole suite runs at once.
vi.setConfig({ testTimeout: 20_000 });

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.clearAllMocks();
  api.getApplication.mockResolvedValue(application);
  api.getCoverLetter.mockResolvedValue({ coverLetter: letter });
  api.suggestCompanies.mockResolvedValue({ companies: [] });
  api.listTags.mockResolvedValue({ tags: [] });
  api.checkDuplicates.mockResolvedValue({ verdict: 'none', matches: [], contacts: [] });
  api.updateApplication.mockImplementation(async (_id: string, body: object) => ({ ...application, ...body }));
  api.updateNote.mockImplementation(async (id: string, body: object) => ({
    ...application.notes.find((one) => one.id === id),
    ...body,
  }));
  api.saveCoverLetter.mockImplementation(async (_type: string, _id: string, body: string) => ({
    coverLetter: { ...letter, body },
  }));
});

afterEach(() => {
  cleanup();
});

describe('ApplicationDetailPage', () => {
  it('saves fields, one note and the letter with one button, and only what changed', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(editNote('Call'));

    const body = screen.getByDisplayValue('Went well');
    expect(document.activeElement).toBe(body);
    expect(saveButton().disabled).toBe(true);

    await user.type(body, '!');
    await user.type(screen.getByRole('textbox', { name: /^Location/ }), ' C');
    await user.type(screen.getByRole('textbox', { name: 'Cover letter' }), ' team');
    await user.click(saveButton());

    await waitFor(() => expect(api.saveCoverLetter).toHaveBeenCalledWith('application', 'app-1', 'Dear Acme team'));
    expect(api.updateApplication.mock.calls).toEqual([['app-1', { location: 'Lund C' }]]);
    expect(api.updateNote.mock.calls).toEqual([['note-a', { body: 'Went well!' }]]);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Save changes/ })).toBeNull());
  });

  it('leaves the application itself alone when only a note changed', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(editNote('Job ad'));
    await user.click(screen.getAllByRole('checkbox', { name: 'Pinned' })[1]!);
    await user.click(saveButton());
    await waitFor(() => expect(api.updateNote.mock.calls).toEqual([['note-b', { pinned: true }]]));
    expect(api.updateApplication).not.toHaveBeenCalled();
    expect(api.saveCoverLetter).not.toHaveBeenCalled();
  });

  it('checks for duplicates only once the company or title is changed', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(editNote('Call'));
    expect(api.checkDuplicates).not.toHaveBeenCalled();

    await user.type(screen.getByRole('textbox', { name: /Job title/ }), ' II');
    await waitFor(() =>
      expect(api.checkDuplicates).toHaveBeenCalledWith({
        company: 'Acme',
        title: 'Backend Engineer II',
        excludeId: 'app-1',
      }),
    );
  });
});

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp } from 'antd';
import type { CoverLetter } from '@jobtrack/shared';
import i18n from '../i18n.js';
import { CoverLetterCard, countWords } from './CoverLetterCard.js';

const api = vi.hoisted(() => ({
  getCoverLetter: vi.fn(),
  saveCoverLetter: vi.fn(),
  deleteCoverLetter: vi.fn(),
}));
vi.mock('../api/index.js', () => ({ api }));

function letter(body: string): CoverLetter {
  return {
    id: 'letter-1',
    targetType: 'opening',
    targetId: 'opening-1',
    body,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AntApp>
        <CoverLetterCard targetType="opening" targetId="opening-1" />
      </AntApp>
    </QueryClientProvider>,
  );
}

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('countWords', () => {
  it('counts words across lines and ignores surrounding space', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   ')).toBe(0);
    expect(countWords('Dear team,\n\nI would like  to apply.')).toBe(7);
  });
});

describe('CoverLetterCard', () => {
  it('invites writing one when there is no letter yet', async () => {
    api.getCoverLetter.mockResolvedValue({ coverLetter: null });
    renderCard();
    expect(await screen.findByText('No cover letter yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Write one/ })).toBeTruthy();
    expect(api.getCoverLetter).toHaveBeenCalledWith('opening', 'opening-1');
  });

  it('copies the letter to the clipboard from the header and from under the letter', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    api.getCoverLetter.mockResolvedValue({ coverLetter: letter('Dear team,\n\nHire me.') });

    renderCard();
    const buttons = await screen.findAllByRole('button', { name: /Copy/ });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) await user.click(button);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenCalledWith('Dear team,\n\nHire me.');
  });

  it('falls back to the copy command outside a secure context', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    let copied: string | undefined;
    const execCommand = vi.fn(() => {
      copied = document.querySelector('textarea')?.value;
      return true;
    });
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    api.getCoverLetter.mockResolvedValue({ coverLetter: letter('Dear team,\n\nHire me.') });

    renderCard();
    await user.click((await screen.findAllByRole('button', { name: /Copy/ }))[0]!);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(writeText).not.toHaveBeenCalled();
    expect(copied).toBe('Dear team,\n\nHire me.');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('copies a selection of the letter as plain text only', async () => {
    api.getCoverLetter.mockResolvedValue({ coverLetter: letter('Dear team,\n\nHire me.') });
    renderCard();
    const paragraph = await screen.findByText(/Hire me\./);
    const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'Hire me.' } as Selection);

    const setData = vi.fn();
    const notPrevented = fireEvent.copy(paragraph, { clipboardData: { setData } });

    expect(setData).toHaveBeenCalledTimes(1);
    expect(setData).toHaveBeenCalledWith('text/plain', 'Hire me.');
    expect(notPrevented).toBe(false);
    selection.mockRestore();
  });

  it('edits and saves the letter', async () => {
    const user = userEvent.setup();
    api.getCoverLetter.mockResolvedValue({ coverLetter: letter('First draft') });
    api.saveCoverLetter.mockResolvedValue({ coverLetter: letter('Second draft') });

    renderCard();
    await user.click(await screen.findByRole('button', { name: /Edit/ }));
    const box = screen.getByRole('textbox', { name: 'Cover letter' });
    await user.clear(box);
    await user.type(box, 'Second draft');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => expect(api.saveCoverLetter).toHaveBeenCalledWith('opening', 'opening-1', 'Second draft'));
  });
});

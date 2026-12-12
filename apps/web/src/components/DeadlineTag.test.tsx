import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import i18n from '../i18n.js';
import { DeadlineTag } from './DeadlineTag.js';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 10, 12));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('DeadlineTag', () => {
  it('shows a distant deadline as a plain date', () => {
    render(<DeadlineTag opening={{ deadlineOn: '2027-01-20', withdrawnOn: null }} />);
    expect(screen.getByText('2027-01-20')).toBeTruthy();
    expect(screen.queryByText(/left/)).toBeNull();
  });

  it('warns when the deadline is close, and on the day itself', () => {
    render(<DeadlineTag opening={{ deadlineOn: '2026-12-12', withdrawnOn: null }} />);
    expect(screen.getByText('2 days left')).toBeTruthy();
    cleanup();
    render(<DeadlineTag opening={{ deadlineOn: '2026-12-10', withdrawnOn: null }} />);
    expect(screen.getByText('Last day')).toBeTruthy();
  });

  it('shows a passed deadline and a withdrawn ad both as expired', () => {
    render(<DeadlineTag opening={{ deadlineOn: '2026-12-09', withdrawnOn: null }} />);
    expect(screen.getByText('Expired')).toBeTruthy();
    cleanup();
    render(<DeadlineTag opening={{ deadlineOn: '2027-01-20', withdrawnOn: '2026-12-08' }} />);
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.queryByText('Withdrawn')).toBeNull();
  });

  it('stays quiet about an opening that is dealt with', () => {
    render(<DeadlineTag quiet opening={{ deadlineOn: '2026-12-01', withdrawnOn: null }} />);
    expect(screen.getByText('2026-12-01')).toBeTruthy();
    expect(screen.queryByText('Expired')).toBeNull();
  });
});

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OpeningListItem } from '@jobtrack/shared';
import i18n from '../i18n.js';
import { DeadlineAlert } from './OpeningsPage.js';

/** The alert only reads the id; the rest of an opening does not matter here. */
function openings(...ids: string[]): OpeningListItem[] {
  return ids.map((id) => ({ id }) as OpeningListItem);
}

function renderAlert(list: OpeningListItem[]) {
  return render(<DeadlineAlert kind="expired" openings={list} filtered={false} onShow={vi.fn()} />);
}

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('DeadlineAlert', () => {
  it('shows nothing when no opening is in the group', () => {
    renderAlert([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays closed on the next visit until another opening joins the group', async () => {
    const user = userEvent.setup();
    const first = renderAlert(openings('a', 'b'));
    expect(screen.getByText('2 openings have expired.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText('2 openings have expired.')).toBeNull());
    first.unmount();

    // A later visit with the same openings: still closed.
    const again = renderAlert(openings('a', 'b'));
    expect(screen.queryByRole('alert')).toBeNull();
    again.unmount();

    // One of them archived: nothing new to warn about.
    const fewer = renderAlert(openings('b'));
    expect(screen.queryByRole('alert')).toBeNull();
    fewer.unmount();

    // A new one expires: the alert is back, counting the whole group.
    renderAlert(openings('a', 'b', 'c'));
    expect(screen.getByText('3 openings have expired.')).toBeTruthy();
  });
});

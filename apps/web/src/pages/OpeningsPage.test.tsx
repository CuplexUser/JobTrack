import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OpeningListItem } from '@jobtrack/shared';
import i18n from '../i18n.js';
import { DeadlineAlert, parseSort } from './OpeningsPage.js';

/** The alert only reads the id; the rest of an opening does not matter here. */
function openings(...ids: string[]): OpeningListItem[] {
  return ids.map((id) => ({ id }) as OpeningListItem);
}

function renderAlert(list: OpeningListItem[], onArchive?: () => Promise<void>) {
  return render(
    <DeadlineAlert kind="expired" openings={list} filtered={false} onShow={vi.fn()} onArchive={onArchive} />,
  );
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

    // A new one expires: the alert is back, telling the new one from those already seen.
    renderAlert(openings('a', 'b', 'c'));
    expect(screen.getByText('1 more opening has expired, 3 in all.')).toBeTruthy();
  });

  it('archives the whole group only after asking', async () => {
    const user = userEvent.setup();
    const onArchive = vi.fn().mockResolvedValue(undefined);
    renderAlert(openings('a', 'b'), onArchive);

    await user.click(screen.getByRole('button', { name: 'Archive all' }));
    expect(onArchive).not.toHaveBeenCalled();
    expect(await screen.findByText('Archive 2 openings?')).toBeTruthy();

    const confirm = screen.getAllByRole('button', { name: 'Archive all' }).at(-1)!;
    await user.click(confirm);
    await waitFor(() => expect(onArchive).toHaveBeenCalledTimes(1));
  });

  it('offers no archiving without a handler', () => {
    renderAlert(openings('a'));
    expect(screen.queryByRole('button', { name: 'Archive all' })).toBeNull();
  });
});

describe('parseSort', () => {
  it('carries the presets of the old order toggle over as column sorts', () => {
    expect(parseSort('newest')).toBeNull();
    expect(parseSort('deadline')).toEqual({ column: 'deadline', order: 'ascend' });
    expect(parseSort('fit')).toEqual({ column: 'fit', order: 'descend' });
  });

  it('reads a column sort and turns anything else down', () => {
    expect(parseSort({ column: 'company', order: 'descend' })).toEqual({ column: 'company', order: 'descend' });
    expect(parseSort({ column: 'salary', order: 'ascend' })).toBeUndefined();
    expect(parseSort({ column: 'company', order: 'sideways' })).toBeUndefined();
    expect(parseSort(42)).toBeUndefined();
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, parsePageSize, usePagedTable } from './usePagedTable.js';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('parsePageSize', () => {
  it('accepts only the sizes on offer', () => {
    for (const size of PAGE_SIZE_OPTIONS) expect(parsePageSize(size)).toBe(size);
    // 20 was antd's own option before the list was set here.
    expect(parsePageSize(20)).toBeUndefined();
    expect(parsePageSize('25')).toBeUndefined();
  });
});

describe('usePagedTable', () => {
  it('offers the default size as an option, in a picker you cannot type into', () => {
    const { result } = renderHook(() => usePagedTable('test.pageSize'));
    expect(result.current.pageSize).toBe(DEFAULT_PAGE_SIZE);
    expect(result.current.pageSizeOptions).toContain(DEFAULT_PAGE_SIZE);
    expect(result.current.showSizeChanger).toEqual({ showSearch: false });
    expect(result.current.hideOnSinglePage).toBe(true);
  });

  it('remembers a picked size and then keeps the bar showing', () => {
    const first = renderHook(() => usePagedTable('test.pageSize'));
    act(() => first.result.current.onChange?.(1, 50));
    expect(first.result.current.pageSize).toBe(50);
    expect(first.result.current.hideOnSinglePage).toBe(false);
    first.unmount();

    const again = renderHook(() => usePagedTable('test.pageSize'));
    expect(again.result.current.pageSize).toBe(50);
  });

  it('falls back to the default for a size no longer offered', () => {
    window.localStorage.setItem('jobtrack.pref.view.test.pageSize', '20');
    const { result } = renderHook(() => usePagedTable('test.pageSize'));
    expect(result.current.pageSize).toBe(DEFAULT_PAGE_SIZE);
  });
});

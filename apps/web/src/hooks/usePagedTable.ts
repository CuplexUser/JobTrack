import type { TablePaginationConfig } from 'antd';
import { usePreference } from '../preferences.js';

/** The page sizes a paged list offers. 25 is the default, so it is one of them. */
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

/**
 * A remembered page size, if it is one of the sizes offered. One an older version stored (20,
 * when the picker offered antd's defaults) falls back to the default rather than showing an
 * empty picker.
 */
export function parsePageSize(stored: unknown): number | undefined {
  return PAGE_SIZE_OPTIONS.includes(stored as (typeof PAGE_SIZE_OPTIONS)[number]) ? (stored as number) : undefined;
}

/**
 * Paging for a list table, with the page size remembered under `view.<name>`.
 *
 * The size picker is a plain dropdown: antd's default lets you type into it, but only accepts
 * what you type when it matches a listed size, which reads as a free field that is not.
 */
export function usePagedTable(name: string): TablePaginationConfig {
  const [pageSize, setPageSize] = usePreference('view', name, DEFAULT_PAGE_SIZE, parsePageSize);
  return {
    pageSize,
    pageSizeOptions: [...PAGE_SIZE_OPTIONS],
    showSizeChanger: { showSearch: false },
    // The page size is ours to hold: passing it without taking the change back pins the
    // table to one size whatever the size changer says.
    onChange: (_page, size) => setPageSize(size),
    // Tidy away the bar for a short list, but only while nobody has picked a size: hiding it
    // after a choice would leave no way to pick another.
    hideOnSinglePage: pageSize === DEFAULT_PAGE_SIZE,
  };
}

/**
 * Saved opportunities — things worth revisiting when there is time or the missing details
 * show up. The one action that matters here is Convert: it hands the opening's fields to
 * the same `createApplication` path the New Application form uses, then archives the
 * opening rather than deleting it. Whether the page then opens the new application or stays
 * here (for converting several in a row) is a Settings > Browser > Behavior choice.
 *
 * The Active/Archived switch surfaces openings that have been archived — either converted
 * into an application, or archived by hand (from here or the MCP tools). Archived openings
 * can be restored or deleted for good, and are paged since they only accumulate.
 *
 * The column headers sort the list, and the three sorts used most (newest saved, closing
 * soonest, best fit) are also one click away above it; whichever is picked is remembered.
 *
 * A row opens the opening's own page, where its cover letter is kept ready to copy; the
 * letter column shows at a glance which openings already have one.
 *
 * Openings that close within days or have closed already are warned about above the list,
 * and can be filtered down to. A warning can be closed, and stays closed until another opening
 * joins it, and then says how many are new; the deadline filter still finds them. Deadlines come from the
 * posting when it states one, in a field or in its text. Check deadlines reads the saved text of every
 * active opening again and looks up the Platsbanken ads they link to.
 */

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Empty,
  Flex,
  Input,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { ColumnType, ColumnsType, SortOrder } from 'antd/es/table/interface';
import {
  FileTextOutlined,
  ImportOutlined,
  LinkOutlined,
  PlusOutlined,
  RollbackOutlined,
  SearchOutlined,
  SwapOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { Trans, useTranslation } from 'react-i18next';
import {
  DEADLINE_SOON_DAYS,
  WORK_MODE_LABELS,
  deadlineStatus,
  locationKey,
  matchesAnyLocation,
  normalizeText,
  compareByDeadline,
  type OpeningListItem,
  type PostingDraft,
} from '@jobtrack/shared';
import { useCheckDeadlines, useDeleteOpening, useOpenings, useUpdateOpening } from '../api/hooks.js';
import { OpeningDrawer } from '../components/OpeningDrawer.js';
import { PostingIngestModal } from '../components/PostingIngestModal.js';
import { DeadlineTag } from '../components/DeadlineTag.js';
import { FitBadge } from '../components/FitBadge.js';
import { ConvertOpeningModal } from '../components/ConvertOpeningModal.js';
import { parse, usePreference } from '../preferences.js';
import { usePagedTable } from '../hooks/usePagedTable.js';

type OpeningsView = 'active' | 'archived';
type SortColumn = 'fit' | 'company' | 'jobTitle' | 'savedOn' | 'deadline' | 'location' | 'source';
/** A column and its direction, or null for the API's own order: newest saved first. */
type OpeningsSort = { column: SortColumn; order: 'ascend' | 'descend' } | null;

/** The three sorts used most, one click each above the list. */
type SortPreset = 'newest' | 'deadline' | 'fit';
const PRESET_SORTS: Record<SortPreset, OpeningsSort> = {
  newest: null,
  deadline: { column: 'deadline', order: 'ascend' },
  fit: { column: 'fit', order: 'descend' },
};

/** The preset the sort matches, if it matches one; a sort picked from another header does not. */
function presetOf(sort: OpeningsSort): SortPreset | undefined {
  return (Object.keys(PRESET_SORTS) as SortPreset[]).find(
    (preset) => JSON.stringify(PRESET_SORTS[preset]) === JSON.stringify(sort),
  );
}

const SORT_COLUMNS: readonly SortColumn[] = ['fit', 'company', 'jobTitle', 'savedOn', 'deadline', 'location', 'source'];

/**
 * Reads the remembered sort. Older versions stored only a preset's name here ("newest",
 * "deadline", "fit"), from before the column headers sorted too; those carry over as that preset.
 */
export function parseSort(stored: unknown): OpeningsSort | undefined {
  if (stored === null) return null;
  if (typeof stored === 'string') return stored in PRESET_SORTS ? PRESET_SORTS[stored as SortPreset] : undefined;
  if (typeof stored !== 'object') return undefined;
  const { column, order } = stored as Record<string, unknown>;
  if (!SORT_COLUMNS.includes(column as SortColumn) || (order !== 'ascend' && order !== 'descend')) return undefined;
  return { column: column as SortColumn, order };
}

/** Text that may be missing compares as empty, so those rows gather at one end. */
function compareText(a: string | null | undefined, b: string | null | undefined): number {
  return (a ?? '').localeCompare(b ?? '');
}
type DeadlineFilter = 'soon' | 'expired';

export function OpeningsPage() {
  const { t } = useTranslation('openings');
  const navigate = useNavigate();
  const { message } = AntApp.useApp();

  const [view, setView] = usePreference<OpeningsView>('filters', 'openings.view', 'active', parse.oneOf(['active', 'archived']));
  // Fetched once, active and archived together, so the Active/Archived counts on the
  // segmented control are both known without a second request when the tab is switched.
  const { data, isLoading } = useOpenings({ archived: true });
  const deleteOpening = useDeleteOpening();
  const updateOpening = useUpdateOpening();
  const checkDeadlines = useCheckDeadlines();

  const [locations, setLocations] = usePreference<string[]>('filters', 'openings.locations', [], parse.strings);
  const [storedSort, setSort] = usePreference<OpeningsSort>('view', 'openings.order', null, parseSort);
  // Archived openings pile up over time, so that list is paged; the active one stays whole.
  const archivedPagination = usePagedTable('openings.archivedPageSize');
  const [q, setQ] = usePreference<string>('filters', 'openings.q', '', parse.string);

  const activeOpenings = useMemo(() => (data?.openings ?? []).filter((o) => !o.archived), [data]);
  const archivedOpenings = useMemo(() => (data?.openings ?? []).filter((o) => o.archived), [data]);
  const inView = view === 'archived' ? archivedOpenings : activeOpenings;

  /** Only active openings are warned about: an archived one is already dealt with. */
  const [pickedDeadline, setDeadlineFilter] = useState<DeadlineFilter | undefined>(undefined);
  const deadlineFilter = view === 'active' ? pickedDeadline : undefined;
  const soonOpenings = useMemo(() => activeOpenings.filter((o) => deadlineStatus(o) === 'soon'), [activeOpenings]);
  const expiredOpenings = useMemo(() => activeOpenings.filter((o) => deadlineStatus(o) === 'expired'), [activeOpenings]);
  const soonCount = soonOpenings.length;
  const expiredCount = expiredOpenings.length;

  // Filtered here rather than by the API: the page already holds every opening in this
  // view, `matchesAnyLocation` is the same rule the API applies, and the search words are
  // matched over the same fields `listOpenings`' `q` filter checks server-side.
  const rows = useMemo(() => {
    const words = normalizeText(q).split(' ').filter(Boolean);
    const matching = inView.filter((opening) => {
      if (!matchesAnyLocation(opening.location, locations)) return false;
      if (deadlineFilter && deadlineStatus(opening) !== deadlineFilter) return false;
      if (words.length === 0) return true;
      const haystack = normalizeText(
        [opening.jobTitle, opening.company.name, opening.location, opening.notes].filter(Boolean).join(' '),
      );
      return words.every((word) => haystack.includes(word));
    });
    // Sorting is left to the table's column headers.
    return matching;
  }, [inView, locations, q, deadlineFilter]);

  /** Fit is null on every opening when the user has not filled in a profile yet. */
  const hasProfile = inView.some((opening) => opening.fit !== null);
  // A remembered fit sort has nothing to rank by once the profile is gone.
  const sort = storedSort?.column === 'fit' && !hasProfile ? null : storedSort;

  /**
   * What makes a column sortable from its header. `first` is the direction the first click
   * gives: highest fit and newest date first read best, text A to Z. A third click goes back
   * to the API's order, newest saved first.
   */
  function sortable(
    column: SortColumn,
    compare: (a: OpeningListItem, b: OpeningListItem) => number,
    first: 'ascend' | 'descend' = 'ascend',
  ): Pick<ColumnType<OpeningListItem>, 'key' | 'sorter' | 'sortOrder' | 'sortDirections'> {
    return {
      key: column,
      sorter: compare,
      sortOrder: sort?.column === column ? sort.order : null,
      sortDirections: first === 'ascend' ? ['ascend', 'descend'] : ['descend', 'ascend'],
    };
  }

  /** The locations in this view, grouped like the applications filter, most used first. */
  const locationOptions = useMemo(() => {
    const groups = new Map<string, { label: string; count: number }>();
    for (const opening of inView) {
      const label = opening.location?.replace(/\s+/g, ' ').trim();
      if (!label) continue;
      const group = groups.get(locationKey(label)) ?? { label, count: 0 };
      group.count += 1;
      groups.set(locationKey(label), group);
    }
    return [...groups.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .map((group) => ({ value: group.label, label: `${group.label} (${group.count})` }));
  }, [inView]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);
  /** Set when the drawer was opened from a captured posting rather than from scratch. */
  const [draft, setDraft] = useState<PostingDraft | undefined>(undefined);
  const [editing, setEditing] = useState<OpeningListItem | undefined>(undefined);
  const [converting, setConverting] = useState<OpeningListItem | null>(null);

  async function handleRestore(row: OpeningListItem): Promise<void> {
    try {
      await updateOpening.mutateAsync({ id: row.id, body: { archived: false } });
      message.success(t('page.restoredMessage'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('page.restoreError'));
    }
  }

  /**
   * Archives every opening that can no longer be applied to. Archived rather than deleted:
   * it can be undone from Archived, and a cover letter written for one is kept.
   */
  async function handleArchiveExpired(): Promise<void> {
    const results = await Promise.allSettled(
      expiredOpenings.map((opening) => updateOpening.mutateAsync({ id: opening.id, body: { archived: true } })),
    );
    const archived = results.filter((result) => result.status === 'fulfilled').length;
    if (archived > 0) message.success(t('deadline.archivedMessage', { count: archived }));
    if (archived < results.length) message.error(t('deadline.archiveError', { count: results.length - archived }));
    if (deadlineFilter === 'expired') setDeadlineFilter(undefined);
  }

  async function handleCheckDeadlines(): Promise<void> {
    try {
      const result = await checkDeadlines.mutateAsync();
      // Only worth a warning when nothing came of it because Platsbanken did not answer.
      if (result.checked === 0 && result.failed > 0 && result.updated === 0) {
        message.warning(t('deadline.checkUnavailable'));
        return;
      }
      const parts = [
        t('deadline.checkUpdated', { count: result.updated }),
        ...(result.checked > 0 ? [t('deadline.checkWithdrawn', { count: result.withdrawn })] : []),
        ...(result.failed > 0 ? [t('deadline.checkFailed', { count: result.failed })] : []),
      ];
      message.success(parts.join(' '));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('deadline.checkError'));
    }
  }

  const baseColumns: ColumnsType<OpeningListItem> = [
    ...(hasProfile
      ? [
          {
            title: t('page.columns.fit'),
            width: 80,
            ...sortable('fit', (a, b) => (a.fit?.score ?? -1) - (b.fit?.score ?? -1), 'descend'),
            render: (_: unknown, row: OpeningListItem) => <FitBadge fit={row.fit} />,
          },
        ]
      : []),
    {
      title: t('page.columns.company'),
      dataIndex: ['company', 'name'],
      ...sortable('company', (a, b) => compareText(a.company.name, b.company.name)),
    },
    {
      title: t('page.columns.jobTitle'),
      dataIndex: 'jobTitle',
      ...sortable('jobTitle', (a, b) => compareText(a.jobTitle, b.jobTitle)),
      render: (jobTitle: string, row) => (
        <Link to={`/openings/${row.id}`} onClick={(event) => event.stopPropagation()}>
          {jobTitle}
        </Link>
      ),
    },
    {
      title: t('page.columns.foundOn'),
      dataIndex: 'savedOn',
      width: 130,
      ...sortable('savedOn', (a, b) => compareText(a.savedOn, b.savedOn), 'descend'),
    },
    {
      title: t('page.columns.deadline'),
      width: 150,
      // Closing soonest first, then no deadline, then expired: the order that needs acting on.
      ...sortable('deadline', (a, b) => compareByDeadline(a, b)),
      render: (_, row) => <DeadlineTag opening={row} quiet={row.archived} />,
    },
    {
      title: t('page.columns.location'),
      ...sortable('location', (a, b) => compareText(a.location, b.location)),
      render: (_, row) =>
        [row.location, WORK_MODE_LABELS[row.workMode]].filter(Boolean).join(' · ') || (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: t('page.columns.source'),
      dataIndex: 'sourceName',
      ...sortable('source', (a, b) => compareText(a.sourceName, b.sourceName)),
      render: (v: string | null) => v ?? '—',
    },
    {
      title: (
        <Tooltip title={t('page.columns.coverLetter')}>
          <FileTextOutlined aria-label={t('page.columns.coverLetter')} />
        </Tooltip>
      ),
      key: 'coverLetter',
      width: 56,
      align: 'center',
      render: (_, row) => <CoverLetterMark opening={row} />,
    },
  ];

  const jobUrlButton = (row: OpeningListItem) =>
    row.jobUrl && (
      <Tooltip title={t('page.openPosting')}>
        <Button
          size="small"
          icon={<LinkOutlined />}
          href={row.jobUrl}
          target="_blank"
          rel="noreferrer"
        />
      </Tooltip>
    );

  const deleteButton = (row: OpeningListItem) => (
    <Popconfirm
      title={t('page.deleteConfirmTitle')}
      description={t('page.deleteConfirmDescription')}
      onConfirm={() => deleteOpening.mutate(row.id)}
      okText={t('page.delete')}
      okButtonProps={{ danger: true }}
    >
      <Button size="small" danger>
        {t('page.delete')}
      </Button>
    </Popconfirm>
  );

  const activeColumns: ColumnsType<OpeningListItem> = [
    ...baseColumns,
    {
      title: '',
      key: 'actions',
      width: 260,
      render: (_, row) => (
        <Space onClick={(event) => event.stopPropagation()}>
          {jobUrlButton(row)}
          <Button size="small" icon={<SwapOutlined />} onClick={() => setConverting(row)}>
            {t('page.convert')}
          </Button>
          <Button
            size="small"
            onClick={() => {
              setEditing(row);
              setDraft(undefined);
              setDrawerOpen(true);
            }}
          >
            {t('page.edit')}
          </Button>
          {deleteButton(row)}
        </Space>
      ),
    },
  ];

  const archivedColumns: ColumnsType<OpeningListItem> = [
    ...baseColumns,
    {
      title: t('page.columns.archivedBecause'),
      key: 'reason',
      width: 160,
      render: (_, row) =>
        row.convertedApplicationId ? (
          <Link to={`/applications/${row.convertedApplicationId}`}>
            <Tag color="blue">{t('page.converted')}</Tag>
          </Link>
        ) : deadlineStatus(row) === 'expired' ? (
          <Tag>{t('deadline.expired')}</Tag>
        ) : (
          <Tag>{t('page.archivedByHand')}</Tag>
        ),
    },
    {
      title: '',
      key: 'actions',
      width: 220,
      render: (_, row) => (
        <Space onClick={(event) => event.stopPropagation()}>
          {jobUrlButton(row)}
          <Button
            size="small"
            icon={<RollbackOutlined />}
            loading={updateOpening.isPending}
            onClick={() => handleRestore(row)}
          >
            {t('page.restore')}
          </Button>
          {deleteButton(row)}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Flex justify="space-between" align="center">
        <Space direction="vertical" size={0}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {t('page.title')}
          </Typography.Title>
          <Typography.Text type="secondary">
            {view === 'active' ? t('page.subtitleActive') : t('page.subtitleArchived')}
          </Typography.Text>
        </Space>
        <Space>
          {view === 'active' && activeOpenings.length > 0 && (
            <Tooltip title={t('deadline.checkTip')}>
              <Button
                icon={<SyncOutlined />}
                loading={checkDeadlines.isPending}
                onClick={() => void handleCheckDeadlines()}
              >
                {t('deadline.check')}
              </Button>
            </Tooltip>
          )}
          <Button icon={<ImportOutlined />} onClick={() => setIngestOpen(true)}>
            {t('page.saveFromPosting')}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditing(undefined);
              setDraft(undefined);
              setDrawerOpen(true);
            }}
          >
            {t('page.saveForLater')}
          </Button>
        </Space>
      </Flex>

      <Flex gap={12} wrap align="center">
        <Segmented<OpeningsView>
          value={view}
          onChange={setView}
          options={[
            { label: t('page.active', { count: activeOpenings.length }), value: 'active' },
            { label: t('page.archived', { count: archivedOpenings.length }), value: 'archived' },
          ]}
        />
        <Input
          allowClear
          placeholder={t('page.searchPlaceholder')}
          prefix={<SearchOutlined />}
          style={{ minWidth: 260 }}
          defaultValue={q}
          onChange={(event) => {
            if (event.target.value === '') setQ('');
          }}
          onPressEnter={(event) => setQ((event.target as HTMLInputElement).value)}
        />
        <Select
          // `tags` mode: pick a location from this list, or type any fragment ("Sweden").
          mode="tags"
          allowClear
          placeholder={t('page.locationPlaceholder')}
          style={{ minWidth: 220 }}
          value={locations}
          onChange={(value: string[]) => setLocations(value.map((v) => v.trim()).filter(Boolean))}
          optionFilterProp="value"
          options={locationOptions}
        />
        {view === 'active' && (
          <Select<DeadlineFilter>
            allowClear
            placeholder={t('deadline.filterPlaceholder')}
            style={{ minWidth: 170 }}
            value={deadlineFilter}
            onChange={(value?: DeadlineFilter) => setDeadlineFilter(value)}
            options={[
              { value: 'soon', label: t('deadline.filterSoon', { count: soonCount }) },
              { value: 'expired', label: t('deadline.filterExpired', { count: expiredCount }) },
            ]}
          />
        )}
        <Segmented<SortPreset>
          // A sort picked from another header matches no button, so none is highlighted; an
          // empty value does that, where `undefined` would fall back to the first button.
          value={presetOf(sort) ?? ('' as SortPreset)}
          onChange={(preset) => setSort(PRESET_SORTS[preset])}
          options={[
            { label: t('page.sortNewest'), value: 'newest' },
            { label: t('page.sortDeadline'), value: 'deadline' },
            ...(hasProfile ? [{ label: t('page.sortFit'), value: 'fit' as const }] : []),
          ]}
        />
        {!hasProfile && inView.length > 0 && (
          <Typography.Text type="secondary">
            <Trans i18nKey="page.fillProfile" t={t} components={{ link: <Link to="/settings" /> }} />
          </Typography.Text>
        )}
      </Flex>

      {view === 'active' && (
        <>
          <DeadlineAlert
            kind="soon"
            openings={soonOpenings}
            filtered={deadlineFilter === 'soon'}
            onShow={() => setDeadlineFilter('soon')}
          />
          <DeadlineAlert
            kind="expired"
            openings={expiredOpenings}
            filtered={deadlineFilter === 'expired'}
            onShow={() => setDeadlineFilter('expired')}
            onArchive={handleArchiveExpired}
          />
        </>
      )}

      <Card size="small">
        <Table<OpeningListItem>
          rowKey="id"
          columns={view === 'archived' ? archivedColumns : activeColumns}
          dataSource={rows}
          onChange={(_pagination, _filters, sorter) => {
            const picked = Array.isArray(sorter) ? sorter[0] : sorter;
            const column = picked?.columnKey as SortColumn | undefined;
            const order: SortOrder | undefined = picked?.order;
            setSort(column && order ? { column, order } : null);
          }}
          onRow={(row) => ({
            onClick: () => navigate(`/openings/${row.id}`),
            style: { cursor: 'pointer' },
          })}
          loading={isLoading}
          pagination={view === 'archived' && archivedPagination}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  q || locations.length > 0 || deadlineFilter
                    ? t('page.emptySearch')
                    : view === 'active'
                      ? t('page.emptyActive', { action: t('page.saveForLater') })
                      : t('page.emptyArchived')
                }
              />
            ),
          }}
        />
      </Card>

      <OpeningDrawer
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setDraft(undefined);
        }}
        opening={editing}
        draft={draft}
      />

      <PostingIngestModal
        open={ingestOpen}
        onClose={() => setIngestOpen(false)}
        onUse={(parsed) => {
          setIngestOpen(false);
          setEditing(undefined);
          setDraft(parsed);
          setDrawerOpen(true);
        }}
      />

      <ConvertOpeningModal opening={converting} onClose={() => setConverting(null)} />
    </Space>
  );
}

/**
 * The warning above the list about openings closing soon or already expired.
 *
 * Closing it remembers which openings it listed, so it stays closed on later visits and comes
 * back only when an opening it has not warned about yet joins the group, counting the new ones
 * apart from the ones already seen. The ids are replaced
 * on every close, so the remembered list never outgrows the group itself.
 *
 * With `onArchive`, the alert also offers to archive the whole group, after asking: used for
 * expired and withdrawn openings, which there is no reason to keep among the active ones.
 */
export function DeadlineAlert({
  kind,
  openings,
  filtered,
  onShow,
  onArchive,
}: {
  kind: DeadlineFilter;
  openings: OpeningListItem[];
  filtered: boolean;
  onShow: () => void;
  onArchive?: () => Promise<void>;
}) {
  const { t } = useTranslation('openings');
  const [archiving, setArchiving] = useState(false);
  const [dismissed, setDismissed] = usePreference<string[]>(
    'view',
    `openings.dismissedDeadline.${kind}`,
    [],
    parse.strings,
  );
  const unseen = openings.filter((opening) => !dismissed.includes(opening.id)).length;
  if (unseen === 0) return null;

  // Back after being closed: say how many are new, or the whole group seems to appear at once.
  const total = openings.length;
  const title =
    unseen < total
      ? kind === 'soon'
        ? t('deadline.soonAlertMore', { count: unseen, total, days: DEADLINE_SOON_DAYS })
        : t('deadline.expiredAlertMore', { count: unseen, total })
      : kind === 'soon'
        ? t('deadline.soonAlert', { count: total, days: DEADLINE_SOON_DAYS })
        : t('deadline.expiredAlert', { count: total });
  return (
    <Alert
      type={kind === 'soon' ? 'warning' : 'error'}
      showIcon
      title={title}
      closable={{
        'aria-label': t('deadline.dismiss'),
        onClose: () => setDismissed(openings.map((opening) => opening.id)),
      }}
      action={
        <Space>
          {!filtered && (
            <Button size="small" onClick={onShow}>
              {t('deadline.show')}
            </Button>
          )}
          {onArchive && (
            <Popconfirm
              title={t('deadline.archiveTitle', { count: openings.length })}
              description={t('deadline.archiveDescription')}
              okText={t('deadline.archive')}
              onConfirm={async () => {
                setArchiving(true);
                try {
                  await onArchive();
                } finally {
                  setArchiving(false);
                }
              }}
            >
              <Button size="small" loading={archiving}>
                {t('deadline.archive')}
              </Button>
            </Popconfirm>
          )}
        </Space>
      }
    />
  );
}

/**
 * Whether the opening has a cover letter. A converted opening's letter moved to its
 * application, so those rows show nothing rather than a misleading "no letter".
 */
function CoverLetterMark({ opening }: { opening: OpeningListItem }) {
  const { t } = useTranslation('openings');
  const { token } = theme.useToken();
  if (opening.convertedApplicationId) return null;
  return opening.hasCoverLetter ? (
    <Tooltip title={t('page.coverLetterReady')}>
      <Link to={`/openings/${opening.id}#cover-letter`} onClick={(event) => event.stopPropagation()}>
        <FileTextOutlined style={{ color: token.colorSuccess, fontSize: 16 }} aria-label={t('page.coverLetterReady')} />
      </Link>
    </Tooltip>
  ) : (
    <Tooltip title={t('page.coverLetterMissing')}>
      <FileTextOutlined
        style={{ color: token.colorTextQuaternary, fontSize: 16 }}
        aria-label={t('page.coverLetterMissing')}
      />
    </Tooltip>
  );
}

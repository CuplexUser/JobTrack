/**
 * Saved opportunities — things worth revisiting when there is time or the missing details
 * show up. The one action that matters here is Convert: it hands the opening's fields to
 * the same `createApplication` path the New Application form uses, then archives the
 * opening rather than deleting it. Whether the page then opens the new application or stays
 * here (for converting several in a row) is a Settings > Browser > Behavior choice.
 *
 * The Active/Archived switch surfaces openings that have been archived — either converted
 * into an application, or archived by hand (from here or the MCP tools). Archived openings
 * can be restored or deleted for good.
 *
 * A row opens the opening's own page, where its cover letter is kept ready to copy; the
 * letter column shows at a glance which openings already have one.
 */

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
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
import type { ColumnsType } from 'antd/es/table';
import {
  FileTextOutlined,
  ImportOutlined,
  LinkOutlined,
  PlusOutlined,
  RollbackOutlined,
  SearchOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { Trans, useTranslation } from 'react-i18next';
import {
  WORK_MODE_LABELS,
  locationKey,
  matchesAnyLocation,
  normalizeText,
  type OpeningListItem,
  type PostingDraft,
} from '@jobtrack/shared';
import { useDeleteOpening, useOpenings, useUpdateOpening } from '../api/hooks.js';
import { OpeningDrawer } from '../components/OpeningDrawer.js';
import { PostingIngestModal } from '../components/PostingIngestModal.js';
import { FitBadge } from '../components/FitBadge.js';
import { ConvertOpeningModal } from '../components/ConvertOpeningModal.js';
import { parse, usePreference } from '../preferences.js';

type OpeningsView = 'active' | 'archived';
type OpeningsOrder = 'newest' | 'fit';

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

  const [locations, setLocations] = usePreference<string[]>('filters', 'openings.locations', [], parse.strings);
  const [order, setOrder] = usePreference<OpeningsOrder>('view', 'openings.order', 'newest', parse.oneOf(['newest', 'fit']));
  const [q, setQ] = usePreference<string>('filters', 'openings.q', '', parse.string);

  const activeOpenings = useMemo(() => (data?.openings ?? []).filter((o) => !o.archived), [data]);
  const archivedOpenings = useMemo(() => (data?.openings ?? []).filter((o) => o.archived), [data]);
  const inView = view === 'archived' ? archivedOpenings : activeOpenings;

  // Filtered here rather than by the API: the page already holds every opening in this
  // view, `matchesAnyLocation` is the same rule the API applies, and the search words are
  // matched over the same fields `listOpenings`' `q` filter checks server-side.
  const rows = useMemo(() => {
    const words = normalizeText(q).split(' ').filter(Boolean);
    const matching = inView.filter((opening) => {
      if (!matchesAnyLocation(opening.location, locations)) return false;
      if (words.length === 0) return true;
      const haystack = normalizeText(
        [opening.jobTitle, opening.company.name, opening.location, opening.notes].filter(Boolean).join(' '),
      );
      return words.every((word) => haystack.includes(word));
    });
    // The API already scored every opening; ranking is only a different order of the same rows.
    return order === 'fit' ? [...matching].sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1)) : matching;
  }, [inView, locations, q, order]);

  /** Fit is null on every opening when the user has not filled in a profile yet. */
  const hasProfile = inView.some((opening) => opening.fit !== null);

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

  const baseColumns: ColumnsType<OpeningListItem> = [
    ...(hasProfile
      ? [{ title: t('page.columns.fit'), key: 'fit', width: 70, render: (_: unknown, row: OpeningListItem) => <FitBadge fit={row.fit} /> }]
      : []),
    { title: t('page.columns.company'), dataIndex: ['company', 'name'] },
    {
      title: t('page.columns.jobTitle'),
      dataIndex: 'jobTitle',
      render: (jobTitle: string, row) => (
        <Link to={`/openings/${row.id}`} onClick={(event) => event.stopPropagation()}>
          {jobTitle}
        </Link>
      ),
    },
    { title: t('page.columns.foundOn'), dataIndex: 'savedOn', width: 120 },
    {
      title: t('page.columns.location'),
      key: 'location',
      render: (_, row) =>
        [row.location, WORK_MODE_LABELS[row.workMode]].filter(Boolean).join(' · ') || (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    { title: t('page.columns.source'), dataIndex: 'sourceName', render: (v: string | null) => v ?? '—' },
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
        {hasProfile ? (
          <Segmented
            value={order}
            onChange={(value) => setOrder(value as OpeningsOrder)}
            options={[
              { label: t('page.sortNewest'), value: 'newest' },
              { label: t('page.sortFit'), value: 'fit' },
            ]}
          />
        ) : (
          inView.length > 0 && (
            <Typography.Text type="secondary">
              <Trans i18nKey="page.fillProfile" t={t} components={{ link: <Link to="/settings" /> }} />
            </Typography.Text>
          )
        )}
      </Flex>

      <Card size="small">
        <Table<OpeningListItem>
          rowKey="id"
          columns={view === 'archived' ? archivedColumns : activeColumns}
          dataSource={rows}
          onRow={(row) => ({
            onClick: () => navigate(`/openings/${row.id}`),
            style: { cursor: 'pointer' },
          })}
          loading={isLoading}
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  q || locations.length > 0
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

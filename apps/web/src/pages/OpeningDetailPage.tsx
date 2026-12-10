/**
 * One saved opening in full: the posting, how well it fits, and its cover letter.
 *
 * The page exists so that applying is one place: open the posting, copy the letter Claude
 * wrote for it, then convert the opening. Once converted, the letter has moved to the
 * application, and the card here shows it from there, so it is still what was sent.
 */

import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  App as AntApp,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Flex,
  Popconfirm,
  Result,
  Row,
  Skeleton,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  RollbackOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { WORK_MODE_LABELS, deadlineStatus } from '@jobtrack/shared';
import { useDeleteOpening, useOpening, useUpdateOpening } from '../api/hooks.js';
import { DeadlineTag } from '../components/DeadlineTag.js';
import { FitBadge } from '../components/FitBadge.js';
import { OpeningDrawer } from '../components/OpeningDrawer.js';
import { ConvertOpeningModal } from '../components/ConvertOpeningModal.js';
import { CoverLetterCard } from '../components/CoverLetterCard.js';

export function OpeningDetailPage() {
  const { t } = useTranslation('openings');
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { message } = AntApp.useApp();
  const { data, isLoading, isError } = useOpening(id);
  const remove = useDeleteOpening();
  const update = useUpdateOpening();
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);

  // The list's letter mark links to `#cover-letter`; bring the card into view once it exists.
  useEffect(() => {
    if (data && location.hash === '#cover-letter') {
      document.getElementById('cover-letter')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [data, location.hash]);

  if (isError) {
    return (
      <Result
        status="404"
        title={t('detail.notFound')}
        extra={<Button onClick={() => navigate('/openings')}>{t('detail.back')}</Button>}
      />
    );
  }
  if (isLoading || !data) return <Skeleton active paragraph={{ rows: 10 }} />;

  const converted = data.convertedApplicationId;

  async function restore(): Promise<void> {
    if (!id) return;
    try {
      await update.mutateAsync({ id, body: { archived: false } });
      message.success(t('page.restoredMessage'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('page.restoreError'));
    }
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Flex justify="space-between" align="flex-start" wrap gap={12}>
        <Space direction="vertical" size={4}>
          <Button type="link" icon={<ArrowLeftOutlined />} style={{ padding: 0 }} onClick={() => navigate('/openings')}>
            {t('detail.back')}
          </Button>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {data.jobTitle}
          </Typography.Title>
          <Space size={8} wrap>
            <Link to={`/companies/${data.company.id}`}>{data.company.name}</Link>
            <Typography.Text type="secondary">{t('detail.foundOn', { date: data.savedOn })}</Typography.Text>
            <FitBadge fit={data.fit} />
            {!data.archived && ['soon', 'expired'].includes(deadlineStatus(data)) && <DeadlineTag opening={data} />}
            {converted ? (
              <Link to={`/applications/${converted}`}>
                <Tag color="blue">{t('detail.convertedTag')}</Tag>
              </Link>
            ) : (
              data.archived && <Tag>{t('page.archivedByHand')}</Tag>
            )}
          </Space>
        </Space>

        <Space wrap>
          {data.jobUrl && (
            <Button icon={<LinkOutlined />} href={data.jobUrl} target="_blank" rel="noreferrer">
              {t('detail.openPosting')}
            </Button>
          )}
          {converted ? (
            <Button type="primary" onClick={() => navigate(`/applications/${converted}`)}>
              {t('page.openApplication')}
            </Button>
          ) : data.archived ? (
            <Button icon={<RollbackOutlined />} loading={update.isPending} onClick={() => void restore()}>
              {t('page.restore')}
            </Button>
          ) : (
            <Button type="primary" icon={<SwapOutlined />} onClick={() => setConverting(true)}>
              {t('page.convert')}
            </Button>
          )}
          <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>
            {t('page.edit')}
          </Button>
          <Popconfirm
            title={t('page.deleteConfirmTitle')}
            description={t('page.deleteConfirmDescription')}
            okText={t('page.delete')}
            okButtonProps={{ danger: true }}
            onConfirm={async () => {
              if (!id) return;
              await remove.mutateAsync(id);
              message.success(t('detail.deletedMessage'));
              navigate('/openings');
            }}
          >
            <Button danger icon={<DeleteOutlined />} aria-label={t('page.delete')} />
          </Popconfirm>
        </Space>
      </Flex>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Card title={t('detail.details')}>
              <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
                <Descriptions.Item label={t('page.columns.company')}>{data.company.name}</Descriptions.Item>
                <Descriptions.Item label={t('page.columns.foundOn')}>{data.savedOn}</Descriptions.Item>
                <Descriptions.Item label={t('page.columns.deadline')}>
                  <DeadlineTag opening={data} quiet={data.archived} />
                </Descriptions.Item>
                <Descriptions.Item label={t('page.columns.location')}>{data.location ?? '—'}</Descriptions.Item>
                <Descriptions.Item label={t('drawer.workModeLabel')}>{WORK_MODE_LABELS[data.workMode]}</Descriptions.Item>
                <Descriptions.Item label={t('page.columns.source')}>{data.sourceName ?? '—'}</Descriptions.Item>
                <Descriptions.Item label={t('detail.salary')}>
                  {data.salaryMin || data.salaryMax
                    ? `${data.salaryMin?.toLocaleString() ?? '?'} – ${data.salaryMax?.toLocaleString() ?? '?'} ${data.salaryCurrency ?? ''}`
                    : '—'}
                </Descriptions.Item>
                <Descriptions.Item label={t('detail.posting')} span={2}>
                  {data.jobUrl ? (
                    <a href={data.jobUrl} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>
                      <Space size={4}>
                        <LinkOutlined />
                        {data.jobUrl}
                      </Space>
                    </a>
                  ) : (
                    '—'
                  )}
                </Descriptions.Item>
              </Descriptions>
            </Card>

            <Card title={t('detail.notes')}>
              {data.notes ? (
                <Typography.Paragraph
                  style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}
                  ellipsis={{ rows: 12, expandable: 'collapsible', symbol: (expanded) => t(expanded ? 'detail.less' : 'detail.more') }}
                >
                  {data.notes}
                </Typography.Paragraph>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('detail.noNotes')} />
              )}
            </Card>
          </Space>
        </Col>

        <Col xs={24} lg={10}>
          {converted ? (
            <CoverLetterCard targetType="application" targetId={converted} />
          ) : (
            <CoverLetterCard targetType="opening" targetId={data.id} />
          )}
        </Col>
      </Row>

      <OpeningDrawer open={editing} onClose={() => setEditing(false)} opening={data} />
      <ConvertOpeningModal opening={converting ? data : null} onClose={() => setConverting(false)} />
    </Space>
  );
}

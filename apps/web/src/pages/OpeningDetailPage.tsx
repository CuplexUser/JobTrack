/**
 * One saved opening in full: the posting, how well it fits, and its cover letter.
 *
 * Everything on it is edited in place. Edit, on the page or on any one card, turns all of the
 * fields into inputs, the letter included, and one Save stores them; see `usePageEdit`.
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
  Form,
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
import { usePageEdit, type EditFocus } from '../hooks/usePageEdit.js';
import { DeadlineTag } from '../components/DeadlineTag.js';
import { FitBadge } from '../components/FitBadge.js';
import {
  OpeningDescriptionField,
  OpeningDetailsFields,
  OpeningNotesField,
  toFormValues,
  toPayload,
  type OpeningFormValues,
} from '../components/OpeningForm.js';
import { PageEditActions, PageEditBar } from '../components/PageEditBar.js';
import { ConvertOpeningModal } from '../components/ConvertOpeningModal.js';
import { CoverLetterCard } from '../components/CoverLetterCard.js';

/** Text kept with its line breaks, folded after a dozen lines. */
function LongText({ text, empty }: { text: string | null; empty: string }) {
  const { t } = useTranslation('openings');
  if (!text) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} />;
  return (
    <Typography.Paragraph
      style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}
      ellipsis={{ rows: 12, expandable: 'collapsible', symbol: (expanded) => t(expanded ? 'detail.less' : 'detail.more') }}
    >
      {text}
    </Typography.Paragraph>
  );
}

export function OpeningDetailPage() {
  const { id } = useParams<{ id: string }>();
  // Keyed, so moving from one opening to another never carries half-made edits along.
  return <OpeningDetail key={id} id={id} />;
}

function OpeningDetail({ id }: { id: string | undefined }) {
  const { t } = useTranslation('openings');
  const navigate = useNavigate();
  const location = useLocation();
  const { message } = AntApp.useApp();
  const { data, isLoading, isError } = useOpening(id);
  const remove = useDeleteOpening();
  const update = useUpdateOpening();
  const [converting, setConverting] = useState(false);

  // Once converted, the letter belongs to the application.
  const converted = data?.convertedApplicationId ?? null;
  const letterType = converted ? 'application' : 'opening';
  const letterId = converted ?? data?.id;

  const [form] = Form.useForm<OpeningFormValues>();
  const edit = usePageEdit({
    form,
    toPayload,
    send: async (changes) => void (await update.mutateAsync({ id: id!, body: changes })),
    letterType,
    letterId,
    savedMessage: t('detail.updatedMessage'),
  });
  const { editing } = edit;

  function startEditing(focus?: EditFocus): void {
    if (data) edit.start(toFormValues(data), focus);
  }

  // Edit in the list comes here asking to start right away. The request is dropped from the
  // history entry once honored, so coming back to the page later does not open it again.
  const editRequested = (location.state as { edit?: boolean } | null)?.edit === true;
  const { ready } = edit;
  useEffect(() => {
    if (!editRequested || !ready) return;
    // oxlint-disable-next-line react/set-state-in-effect -- the navigation is the event asking for it
    startEditing();
    navigate(`${location.pathname}${location.hash}`, { replace: true, state: null });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs once per request, when the data is in
  }, [editRequested, ready]);

  // The list's letter mark links to `#cover-letter`; bring the card into view once it exists.
  useEffect(() => {
    if (data && location.hash === '#cover-letter') {
      document.getElementById('cover-letter')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [data, location.hash]);

  // A background refetch can fail too; that must not take the fields away mid-edit.
  if (isError && !editing) {
    return (
      <Result
        status="404"
        title={t('detail.notFound')}
        extra={<Button onClick={() => navigate('/openings')}>{t('detail.back')}</Button>}
      />
    );
  }
  if (isLoading || !data) return <Skeleton active paragraph={{ rows: 10 }} />;

  async function restore(): Promise<void> {
    if (!id) return;
    try {
      await update.mutateAsync({ id, body: { archived: false } });
      message.success(t('page.restoredMessage'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('page.restoreError'));
    }
  }

  const editButton = (focus?: EditFocus) =>
    editing ? null : (
      <Button size="small" icon={<EditOutlined />} disabled={!edit.ready} onClick={() => startEditing(focus)}>
        {t('page.edit')}
      </Button>
    );

  return (
    // Not a Space: `PageEditBar` could not stick inside one.
    <Flex vertical gap={16}>
      <PageEditBar editing={editing}>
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
          {editing ? (
            <PageEditActions edit={edit} form={form} />
          ) : (
            <>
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
              <Button icon={<EditOutlined />} disabled={!ready} onClick={() => startEditing()}>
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
            </>
          )}
        </Space>
      </PageEditBar>

      <Form form={form} layout="vertical" requiredMark="optional" onFinish={() => void edit.save()}>
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14}>
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Card title={t('detail.details')} extra={editButton()}>
                {editing ? (
                  <OpeningDetailsFields savedOnLocked />
                ) : (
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
                )}
              </Card>

              <Card id="opening-notes" title={t('detail.notes')} extra={editButton({ id: 'opening-notes', caret: 'end' })}>
                {editing ? (
                  <OpeningNotesField bare />
                ) : (
                  <LongText text={data.notes} empty={t('detail.noNotes')} />
                )}
              </Card>

              <Card
                id="opening-description"
                title={t('detail.description')}
                extra={editButton({ id: 'opening-description' })}
              >
                {editing ? (
                  <OpeningDescriptionField bare />
                ) : (
                  <LongText text={data.description} empty={t('detail.noDescription')} />
                )}
              </Card>
            </Space>
          </Col>

          <Col xs={24} lg={10}>
            <CoverLetterCard
              targetType={letterType}
              targetId={letterId ?? data.id}
              draft={edit.letterDraft}
              onChange={edit.setLetterDraft}
              onEdit={() => startEditing({ id: 'cover-letter' })}
            />
          </Col>
        </Row>
      </Form>

      <ConvertOpeningModal opening={converting ? data : null} onClose={() => setConverting(false)} />
    </Flex>
  );
}

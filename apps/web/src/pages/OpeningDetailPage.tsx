/**
 * One saved opening in full: the posting, how well it fits, and its cover letter.
 *
 * Everything on it is edited in place. Edit, on the page or on any one card, turns all of the
 * fields into inputs, the letter included, and one Save stores them. Only what was changed is
 * sent, so a field Claude rewrote over MCP in the meantime is not put back to its old value.
 *
 * The page exists so that applying is one place: open the posting, copy the letter Claude
 * wrote for it, then convert the opening. Once converted, the letter has moved to the
 * application, and the card here shows it from there, so it is still what was sent.
 */

import { useEffect, useState, type CSSProperties } from 'react';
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
  theme,
} from 'antd';
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  RollbackOutlined,
  SaveOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { WORK_MODE_LABELS, deadlineStatus } from '@jobtrack/shared';
import {
  useCoverLetter,
  useDeleteOpening,
  useOpening,
  useSaveCoverLetter,
  useUpdateOpening,
} from '../api/hooks.js';
import { ApiError } from '../api/client.js';
import { DeadlineTag } from '../components/DeadlineTag.js';
import { FitBadge } from '../components/FitBadge.js';
import {
  OpeningDescriptionField,
  OpeningDetailsFields,
  OpeningNotesField,
  changedFields,
  showFieldErrors,
  toFormValues,
  toPayload,
  type OpeningFormValues,
  type OpeningPayload,
} from '../components/OpeningForm.js';
import { useReportUnsaved } from '../components/UnsavedChanges.js';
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

/** The height of the app's own sticky header, which the page's Save bar stops under. */
const APP_HEADER_HEIGHT = 64;

/** The card whose text box gets the cursor when editing starts from it, by element id. */
type TextCard = 'opening-notes' | 'opening-description' | 'cover-letter';

/** What was stored when editing began, to tell what the user changed. */
interface Baseline {
  opening: OpeningPayload;
  letter: string;
}

export function OpeningDetailPage() {
  const { id } = useParams<{ id: string }>();
  // Keyed, so moving from one opening to another never carries half-made edits along.
  return <OpeningDetail key={id} id={id} />;
}

function OpeningDetail({ id }: { id: string | undefined }) {
  const { t } = useTranslation('openings');
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const location = useLocation();
  const { message } = AntApp.useApp();
  const { data, isLoading, isError } = useOpening(id);
  const remove = useDeleteOpening();
  const update = useUpdateOpening();
  const saveLetter = useSaveCoverLetter();
  const [converting, setConverting] = useState(false);

  // Once converted, the letter belongs to the application.
  const letterType = data?.convertedApplicationId ? 'application' : 'opening';
  const letterId = data ? (data.convertedApplicationId ?? data.id) : undefined;
  const { data: letter, isLoading: letterLoading } = useCoverLetter(letterType, letterId);

  const [form] = Form.useForm<OpeningFormValues>();
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [letterDraft, setLetterDraft] = useState('');
  const [focused, setFocused] = useState<TextCard | null>(null);
  const editing = baseline !== null;
  const watched = Form.useWatch((values: OpeningFormValues) => values, { form, preserve: true });
  const letterChanged = editing && letterDraft.trim() !== baseline.letter.trim();
  const dirty =
    editing &&
    (letterChanged ||
      (watched !== undefined && Object.keys(changedFields(baseline.opening, toPayload(watched))).length > 0));
  useReportUnsaved(dirty);

  function startEditing(card: TextCard | null = null): void {
    if (!data || letterLoading) return;
    const values = toFormValues(data);
    form.setFieldsValue(values);
    setLetterDraft(letter?.body ?? '');
    setFocused(card);
    setBaseline({ opening: toPayload(values), letter: letter?.body ?? '' });
  }

  useEffect(() => {
    if (!editing || !focused) return;
    const box = document.querySelector<HTMLTextAreaElement>(`#${focused} textarea`);
    box?.focus();
    // Notes are mostly added to; the long texts are better opened at their start.
    if (focused === 'opening-notes') box?.setSelectionRange(box.value.length, box.value.length);
  }, [editing, focused]);

  // Edit in the list comes here asking to start right away. The request is dropped from the
  // history entry once honored, so coming back to the page later does not open it again.
  const editRequested = (location.state as { edit?: boolean } | null)?.edit === true;
  const ready = data !== undefined && !letterLoading;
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

  const converted = data.convertedApplicationId;
  const saving = update.isPending || saveLetter.isPending;

  async function restore(): Promise<void> {
    if (!id) return;
    try {
      await update.mutateAsync({ id, body: { archived: false } });
      message.success(t('page.restoredMessage'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('page.restoreError'));
    }
  }

  async function handleSave(): Promise<void> {
    // Enter in a field submits too, even while an earlier save is still running.
    if (!id || !letterId || !baseline || saving) return;
    if (letterChanged && letterDraft.trim() === '') {
      message.warning(t('coverLetter.emptyError'));
      return;
    }
    const opening = toPayload(form.getFieldsValue(true) as OpeningFormValues);
    const changes = changedFields(baseline.opening, opening);
    try {
      if (Object.keys(changes).length > 0) {
        await update.mutateAsync({ id, body: changes });
        // Should the letter fail below, saving again only has the letter left to send.
        setBaseline({ ...baseline, opening });
      }
      if (letterChanged) await saveLetter.mutateAsync({ targetType: letterType, id: letterId, body: letterDraft });
      setBaseline(null);
      message.success(t('detail.updatedMessage'));
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        showFieldErrors(form, error);
        message.error(t('drawer.validationError'));
      } else {
        message.error(error instanceof Error ? error.message : t('drawer.saveError'));
      }
    }
  }

  const editButton = (card: TextCard | null) =>
    editing ? null : (
      <Button size="small" icon={<EditOutlined />} disabled={letterLoading} onClick={() => startEditing(card)}>
        {t('page.edit')}
      </Button>
    );

  // Kept in view while editing: the fields run longer than the screen.
  const editingBar: CSSProperties = {
    position: 'sticky',
    top: APP_HEADER_HEIGHT,
    zIndex: 5,
    paddingBlock: 12,
    background: token.colorBgLayout,
  };

  return (
    // Not a Space: that boxes each child in, and the sticky bar could not leave its box.
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="flex-start" wrap gap={12} style={editing ? editingBar : undefined}>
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
            <>
              <Popconfirm
                title={t('detail.discardTitle')}
                okText={t('detail.discard')}
                okButtonProps={{ danger: true }}
                cancelText={t('detail.keepEditing')}
                disabled={!dirty}
                onConfirm={() => setBaseline(null)}
              >
                <Button disabled={saving} onClick={dirty ? undefined : () => setBaseline(null)}>
                  {t('detail.cancel')}
                </Button>
              </Popconfirm>
              <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={() => form.submit()}>
                {t('detail.save')}
              </Button>
            </>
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
              <Button icon={<EditOutlined />} disabled={letterLoading} onClick={() => startEditing()}>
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
      </Flex>

      <Form form={form} layout="vertical" requiredMark="optional" onFinish={() => void handleSave()}>
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14}>
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Card title={t('detail.details')} extra={editButton(null)}>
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

              <Card id="opening-notes" title={t('detail.notes')} extra={editButton('opening-notes')}>
                {editing ? (
                  <OpeningNotesField bare />
                ) : (
                  <LongText text={data.notes} empty={t('detail.noNotes')} />
                )}
              </Card>

              <Card
                id="opening-description"
                title={t('detail.description')}
                extra={editButton('opening-description')}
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
              targetId={converted ?? data.id}
              pageEdit={{
                draft: editing ? letterDraft : null,
                onChange: setLetterDraft,
                onStart: () => startEditing('cover-letter'),
              }}
            />
          </Col>
        </Row>
      </Form>

      <ConvertOpeningModal opening={converting ? data : null} onClose={() => setConverting(false)} />
    </Flex>
  );
}

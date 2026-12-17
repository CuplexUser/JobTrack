/**
 * One application in full, with its status history and linked notes.
 *
 * The status timeline is the reason the app records events rather than just a current
 * status: "rejected" on its own tells you nothing, but "applied → screening → interview →
 * rejected, over five weeks" tells you where it actually went wrong. The cover letter card
 * holds what was sent; a letter written for an opening moves here when it is converted.
 *
 * Everything on it is edited in place. Edit, on the page, a card or a note, turns all of the
 * fields into inputs, the notes and the letter included, and one Save stores them; see
 * `usePageEdit`. Only adding a note opens a dialog.
 */

import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Empty,
  Flex,
  Form,
  Input,
  List,
  Popconfirm,
  Row,
  Select,
  Skeleton,
  Space,
  Tag,
  Timeline,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  InboxOutlined,
  LinkOutlined,
  PlusOutlined,
  PushpinFilled,
  UndoOutlined,
} from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import {
  APPLICATION_STATUSES,
  WORK_MODE_LABELS,
  nextStatus,
  type ApplicationStatus,
  type JobApplicationDetail,
  type Note,
} from '@jobtrack/shared';
import {
  useApplication,
  useChangeStatus,
  useDeleteApplication,
  useDeleteNote,
  useSaveNote,
  useUpdateApplication,
} from '../api/hooks.js';
import { changedFields, usePageEdit, type EditFocus } from '../hooks/usePageEdit.js';
import { StatusTag } from '../components/StatusTag.js';
import {
  ApplicationDetailsFields,
  EditedDuplicateAlert,
  toFormValues,
  toPayload,
  type ApplicationFormValues,
} from '../components/ApplicationForm.js';
import { PageEditActions, PageEditBar } from '../components/PageEditBar.js';
import { NoteModal } from '../components/NoteModal.js';
import { ApplicationPeopleCard } from '../components/PeopleCard.js';
import { CoverLetterCard } from '../components/CoverLetterCard.js';
import { useStatusLabel } from '../hooks/useLabels.js';

type NoteFields = Pick<Note, 'title' | 'body' | 'pinned'>;

/** The application's own fields plus its notes, by id. */
type PageValues = ApplicationFormValues & { notes: Record<string, NoteFields> };

function toPageValues(application: JobApplicationDetail): PageValues {
  return {
    ...toFormValues(application),
    notes: Object.fromEntries(
      application.notes.map(({ id, title, body, pinned }) => [id, { title, body, pinned }]),
    ),
  };
}

function toPagePayload({ notes, ...values }: PageValues) {
  return {
    ...toPayload(values),
    notes: Object.fromEntries(
      Object.entries(notes ?? {}).map(([id, note]) => [id, { ...note, title: (note.title ?? '').trim() }]),
    ),
  };
}

export function ApplicationDetailPage() {
  const { id } = useParams<{ id: string }>();
  // Keyed, so moving from one application to another never carries half-made edits along.
  return <ApplicationDetail key={id} id={id} />;
}

function ApplicationDetail({ id }: { id: string | undefined }) {
  const { t } = useTranslation('applications');
  const statusLabel = useStatusLabel();
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const { data, isLoading } = useApplication(id);
  const changeStatus = useChangeStatus();
  const remove = useDeleteApplication();
  const update = useUpdateApplication();
  const removeNote = useDeleteNote();
  const saveNote = useSaveNote();
  const [addingNote, setAddingNote] = useState(false);

  const [form] = Form.useForm<PageValues>();
  const edit = usePageEdit({
    form,
    toPayload: toPagePayload,
    send: async ({ notes, ...changes }, before) => {
      if (Object.keys(changes).length > 0) await update.mutateAsync({ id: id!, body: changes });
      // Each note is a record of its own: only the ones that changed, and only what did.
      for (const [noteId, note] of Object.entries(notes ?? {})) {
        const body = changedFields(before.notes[noteId] ?? {}, note);
        if (Object.keys(body).length > 0) await saveNote.mutateAsync({ id: noteId, body });
      }
    },
    letterType: 'application',
    letterId: data?.id,
    savedMessage: t('drawer.updatedMessage'),
  });
  const { editing } = edit;

  function startEditing(focus?: EditFocus): void {
    if (data) edit.start(toPageValues(data), focus);
  }

  if (isLoading || !data) return <Skeleton active paragraph={{ rows: 10 }} />;

  const advance = nextStatus(data.status);

  async function setStatus(status: ApplicationStatus): Promise<void> {
    if (!id) return;
    await changeStatus.mutateAsync({ id, body: { status, comment: null } });
    message.success(t('detail.movedMessage', { status: statusLabel(status) }));
  }

  async function setArchived(archived: boolean): Promise<void> {
    if (!id) return;
    await update.mutateAsync({ id, body: { archived } });
    message.success(t(archived ? 'detail.archivedMessage' : 'detail.restoredMessage'));
  }

  const editButton = (focus?: EditFocus) =>
    editing ? null : (
      <Button size="small" icon={<EditOutlined />} disabled={!edit.ready} onClick={() => startEditing(focus)}>
        {t('detail.edit')}
      </Button>
    );

  return (
    // Not a Space: `PageEditBar` could not stick inside one.
    <Flex vertical gap={16}>
      <PageEditBar editing={editing}>
        <Space direction="vertical" size={4}>
          <Button
            type="link"
            icon={<ArrowLeftOutlined />}
            style={{ padding: 0 }}
            onClick={() => navigate('/applications')}
          >
            {t('detail.back')}
          </Button>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {data.jobTitle}
          </Typography.Title>
          <Space size={8} wrap>
            <Link to={`/companies/${data.company.id}`}>{data.company.name}</Link>
            <Typography.Text type="secondary">{t('detail.appliedOn', { date: data.appliedOn })}</Typography.Text>
            <StatusTag status={data.status} />
            {data.archived && <Tag>{t('detail.archivedTag')}</Tag>}
          </Space>
        </Space>

        <Space wrap>
          {editing ? (
            <PageEditActions edit={edit} form={form} />
          ) : (
            <>
              {advance && (
                <Button type="primary" onClick={() => void setStatus(advance)}>
                  {t('detail.moveTo', { status: statusLabel(advance) })}
                </Button>
              )}
              <Select
                style={{ width: 150 }}
                value={data.status}
                onChange={(value) => void setStatus(value)}
                options={APPLICATION_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
              />
              <Button icon={<EditOutlined />} disabled={!edit.ready} onClick={() => startEditing()}>
                {t('detail.edit')}
              </Button>
              <Button
                icon={data.archived ? <UndoOutlined /> : <InboxOutlined />}
                loading={update.isPending}
                onClick={() => void setArchived(!data.archived)}
              >
                {t(data.archived ? 'detail.restore' : 'detail.archive')}
              </Button>
              <Popconfirm
                title={t('detail.deleteTitle')}
                description={t('detail.deleteDescription')}
                okText={t('detail.deleteConfirm')}
                okButtonProps={{ danger: true }}
                onConfirm={async () => {
                  if (!id) return;
                  await remove.mutateAsync(id);
                  message.success(t('detail.deletedMessage'));
                  navigate('/applications');
                }}
              >
                <Button danger icon={<DeleteOutlined />} />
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
                  <>
                    <EditedDuplicateAlert application={data} />
                    <ApplicationDetailsFields />
                  </>
                ) : (
                  <Descriptions column={{ xs: 1, sm: 2 }} size="small" bordered>
                    <Descriptions.Item label={t('detail.fields.company')}>{data.company.name}</Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.appliedOn')}>{data.appliedOn}</Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.location')}>{data.location ?? '—'}</Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.workMode')}>
                      {WORK_MODE_LABELS[data.workMode]}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.source')}>{data.sourceName ?? '—'}</Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.followUp')}>{data.followUpOn ?? '—'}</Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.salary')} span={2}>
                      {data.salaryMin || data.salaryMax
                        ? `${data.salaryMin?.toLocaleString() ?? '?'} – ${data.salaryMax?.toLocaleString() ?? '?'} ${data.salaryCurrency ?? ''}`
                        : '—'}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.posting')} span={2}>
                      {data.jobUrl ? (
                        <a href={data.jobUrl} target="_blank" rel="noreferrer">
                          <Space size={4}>
                            <LinkOutlined />
                            {data.jobUrl}
                          </Space>
                        </a>
                      ) : (
                        '—'
                      )}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('detail.fields.tags')} span={2}>
                      {data.tags.length > 0 ? (
                        <Space size={4} wrap>
                          {data.tags.map((tag) => (
                            <Tag key={tag.id}>{tag.name}</Tag>
                          ))}
                        </Space>
                      ) : (
                        '—'
                      )}
                    </Descriptions.Item>
                  </Descriptions>
                )}
              </Card>

              <ApplicationPeopleCard application={data} />
            </Space>
          </Col>

          <Col xs={24} lg={10}>
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Card title={t('detail.statusHistory')}>
                {data.statusEvents.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('detail.noStatusChanges')} />
                ) : (
                  <Timeline
                    items={data.statusEvents.map((event) => ({
                      color:
                        event.toStatus === 'offer'
                          ? 'green'
                          : event.toStatus === 'rejected'
                            ? 'red'
                            : 'blue',
                      children: (
                        <Space direction="vertical" size={0}>
                          <Typography.Text strong>
                            {event.fromStatus
                              ? t('detail.statusChange', { from: statusLabel(event.fromStatus), to: statusLabel(event.toStatus) })
                              : t('detail.appliedLabel')}
                          </Typography.Text>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {event.occurredOn}
                          </Typography.Text>
                          {event.comment && <Typography.Text>{event.comment}</Typography.Text>}
                        </Space>
                      ),
                    }))}
                  />
                )}
              </Card>

              <CoverLetterCard
                targetType="application"
                targetId={data.id}
                draft={edit.letterDraft}
                onChange={edit.setLetterDraft}
                onEdit={() => startEditing({ id: 'cover-letter' })}
              />

              <Card
                title={t('detail.notesTitle', { count: data.notes.length })}
                extra={
                  editing ? null : (
                    <Button size="small" icon={<PlusOutlined />} onClick={() => setAddingNote(true)}>
                      {t('detail.addNote')}
                    </Button>
                  )
                }
              >
                {data.notes.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('detail.noNotes')} />
                ) : editing ? (
                  <NoteFieldsList notes={data.notes} />
                ) : (
                  <List
                    size="small"
                    dataSource={data.notes}
                    renderItem={(note) => (
                      <List.Item
                        actions={[
                          <Button
                            key="edit"
                            type="text"
                            icon={<EditOutlined />}
                            aria-label={t('detail.edit')}
                            disabled={!edit.ready}
                            onClick={() => startEditing({ id: `note-${note.id}`, caret: 'end' })}
                          />,
                          <Popconfirm
                            key="delete"
                            title={t('detail.deleteNoteTitle')}
                            okText={t('detail.deleteConfirm')}
                            okButtonProps={{ danger: true }}
                            onConfirm={async () => {
                              await removeNote.mutateAsync(note.id);
                              message.success(t('detail.noteDeletedMessage'));
                            }}
                          >
                            <Button type="text" danger icon={<DeleteOutlined />} />
                          </Popconfirm>,
                        ]}
                      >
                        <List.Item.Meta
                          title={
                            <Space size={8}>
                              {note.pinned && <PushpinFilled style={{ color: '#faad14' }} />}
                              <Typography.Text strong>{note.title}</Typography.Text>
                            </Space>
                          }
                          description={
                            <Typography.Paragraph
                              style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}
                              ellipsis={{ rows: 4, expandable: true, symbol: t('detail.notesMore') }}
                            >
                              {note.body}
                            </Typography.Paragraph>
                          }
                        />
                      </List.Item>
                    )}
                  />
                )}
              </Card>
            </Space>
          </Col>
        </Row>
      </Form>

      <NoteModal
        open={addingNote}
        note={null}
        target={{ type: 'application', id: data.id, label: data.jobTitle }}
        onClose={() => setAddingNote(false)}
      />
    </Flex>
  );
}

/** The application's notes as inputs: what the note dialog holds, less where it is attached. */
function NoteFieldsList({ notes }: { notes: readonly Note[] }) {
  const { t } = useTranslation('notes');
  return (
    <>
      {notes.map((note, index) => (
        <div key={note.id} id={`note-${note.id}`}>
          {index > 0 && <Divider />}
          <Form.Item
            name={['notes', note.id, 'title']}
            label={t('modal.titleLabel')}
            rules={[{ required: true, whitespace: true, message: t('modal.titleRequired') }]}
          >
            <Input placeholder={t('modal.titlePlaceholder')} maxLength={200} />
          </Form.Item>
          <Form.Item name={['notes', note.id, 'body']} label={t('modal.noteLabel')}>
            <Input.TextArea autoSize={{ minRows: 4, maxRows: 20 }} placeholder={t('modal.notePlaceholder')} />
          </Form.Item>
          <Form.Item name={['notes', note.id, 'pinned']} valuePropName="checked" style={{ marginBottom: 0 }}>
            <Checkbox>{t('modal.pinnedLabel')}</Checkbox>
          </Form.Item>
        </div>
      ))}
    </>
  );
}

/**
 * The cover letter of an opening or an application, ready to copy into an application form.
 *
 * Usually written by Claude over MCP (the "Prepare an application" and "Write cover letters"
 * prompts), so the card mostly reads and copies; editing is here for the last touches. The
 * letter follows an opening to its application when the opening is converted, which is why
 * one component serves both detail pages.
 *
 * The card shows the text box but does not save: both pages edit everything at once, with one
 * Save for the letter and the rest (`usePageEdit`).
 */

import type { ClipboardEvent } from 'react';
import { App as AntApp, Button, Card, Empty, Flex, Input, Popconfirm, Skeleton, Space, Typography } from 'antd';
import { CopyOutlined, DeleteOutlined, EditOutlined, FileTextOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import type { CoverLetterTarget } from '@jobtrack/shared';
import { useCoverLetter, useDeleteCoverLetter } from '../api/hooks.js';

interface CoverLetterCardProps {
  targetType: CoverLetterTarget;
  targetId: string;
  /** The text being edited, or null while the page only shows the letter. */
  draft: string | null;
  onChange: (text: string) => void;
  /** Edit was pressed on the card. */
  onEdit: () => void;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

/**
 * Puts plain text on the clipboard. The async Clipboard API needs a secure context, which the
 * app is not when it is opened by LAN address over http, so a hidden textarea and the older
 * copy command stand in there; a textarea holds no styling, so that copy is plain text too.
 */
export async function copyPlainText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.select();
    if (!document.execCommand('copy')) throw new Error('Copy command refused');
  } finally {
    area.remove();
  }
}

/**
 * Copying a selection of the letter by hand gives plain text only. Left to the browser it
 * would also carry the page's colors as HTML, so pasting into a light text box brought along
 * the dark theme's light text on a dark background.
 */
function copySelectionAsPlainText(event: ClipboardEvent<HTMLElement>): void {
  const selected = window.getSelection()?.toString() ?? '';
  if (selected === '') return;
  event.clipboardData.setData('text/plain', selected);
  event.preventDefault();
}

export function CoverLetterCard({ targetType, targetId, draft, onChange, onEdit }: CoverLetterCardProps) {
  const { t } = useTranslation('openings');
  const { message } = AntApp.useApp();
  const { data: letter, isLoading } = useCoverLetter(targetType, targetId);
  const remove = useDeleteCoverLetter();

  const editing = draft !== null;

  async function copy(): Promise<void> {
    if (!letter) return;
    try {
      await copyPlainText(letter.body);
      message.success(t('coverLetter.copied'));
    } catch {
      message.error(t('coverLetter.copyError'));
    }
  }

  async function handleDelete(): Promise<void> {
    try {
      await remove.mutateAsync({ targetType, id: targetId });
      message.success(t('coverLetter.deletedMessage'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('coverLetter.saveError'));
    }
  }

  const actions = !editing && letter ? (
    <Space>
      <Button size="small" type="primary" icon={<CopyOutlined />} onClick={() => void copy()}>
        {t('coverLetter.copy')}
      </Button>
      <Button size="small" icon={<EditOutlined />} onClick={onEdit}>
        {t('coverLetter.edit')}
      </Button>
      <Popconfirm
        title={t('coverLetter.deleteTitle')}
        okText={t('coverLetter.delete')}
        okButtonProps={{ danger: true }}
        onConfirm={() => void handleDelete()}
      >
        <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('coverLetter.delete')} />
      </Popconfirm>
    </Space>
  ) : null;

  return (
    <Card
      id="cover-letter"
      title={
        <Space size={8}>
          <FileTextOutlined />
          {t('coverLetter.title')}
        </Space>
      }
      extra={actions}
    >
      {isLoading ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : editing ? (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Input.TextArea
            value={draft}
            onChange={(event) => onChange(event.target.value)}
            autoSize={{ minRows: 12, maxRows: 30 }}
            maxLength={20000}
            placeholder={t('coverLetter.placeholder')}
            aria-label={t('coverLetter.title')}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('coverLetter.words', { count: countWords(draft) })}
          </Typography.Text>
        </Space>
      ) : letter ? (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }} onCopy={copySelectionAsPlainText}>
            {letter.body}
          </Typography.Paragraph>
          {/* A second Copy at the end of the letter, where reading it through leaves you. */}
          <Flex justify="space-between" align="center" gap={8} wrap>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('coverLetter.meta', {
                date: dayjs(letter.updatedAt).format('YYYY-MM-DD HH:mm'),
                count: countWords(letter.body),
              })}
            </Typography.Text>
            <Button size="small" icon={<CopyOutlined />} onClick={() => void copy()}>
              {t('coverLetter.copy')}
            </Button>
          </Flex>
        </Space>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('coverLetter.empty')}>
          <Flex vertical align="center" gap={12}>
            <Typography.Text type="secondary" style={{ maxWidth: 360, textAlign: 'center' }}>
              {t('coverLetter.emptyHint')}
            </Typography.Text>
            <Button icon={<EditOutlined />} onClick={onEdit}>
              {t('coverLetter.write')}
            </Button>
          </Flex>
        </Empty>
      )}
    </Card>
  );
}

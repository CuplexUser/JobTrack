/**
 * The panel that saves a new opening.
 *
 * Deliberately smaller than `ApplicationDrawer`: no status, no tags, no live duplicate
 * check — an opening is a placeholder for something you have not committed to yet, so it
 * should take less effort to capture than a real application does. A saved opening is edited
 * on its own page (`OpeningDetailPage`), with the same fields.
 */

import { useEffect } from 'react';
import { App as AntApp, Button, Drawer, Form, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import type { PostingDraft } from '@jobtrack/shared';
import { useCreateOpening } from '../api/hooks.js';
import { ApiError } from '../api/client.js';
import { showFieldErrors } from '../hooks/usePageEdit.js';
import {
  OpeningDescriptionField,
  OpeningDetailsFields,
  OpeningNotesField,
  toPayload,
  type OpeningFormValues,
} from './OpeningForm.js';

export interface OpeningDrawerProps {
  open: boolean;
  onClose: () => void;
  /**
   * A parsed posting to start from — what "Save from posting" hands over. The form is the
   * same one either way; capture only changes where the first values came from, and every
   * one of them stays editable, because a parsed draft is a guess.
   */
  draft?: PostingDraft | undefined;
}

export function OpeningDrawer({ open, onClose, draft }: OpeningDrawerProps) {
  const { t } = useTranslation('openings');
  const [form] = Form.useForm<OpeningFormValues>();
  const { message } = AntApp.useApp();
  const create = useCreateOpening();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({
      workMode: 'unspecified',
      ...draft,
      savedOn: dayjs(),
      deadlineOn: draft?.deadlineOn ? dayjs(draft.deadlineOn) : null,
    });
  }, [open, draft, form]);

  async function handleSubmit(values: OpeningFormValues): Promise<void> {
    try {
      await create.mutateAsync({ ...toPayload(values), savedOn: values.savedOn.format('YYYY-MM-DD') });
      message.success(t('drawer.savedMessage'));
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        showFieldErrors(form, error);
        message.error(t('drawer.validationError'));
      } else {
        message.error(error instanceof Error ? error.message : t('drawer.saveError'));
      }
    }
  }

  return (
    <Drawer
      title={t('drawer.createTitle')}
      open={open}
      onClose={onClose}
      width={560}
      destroyOnHidden
      extra={
        <Space>
          <Button onClick={onClose}>{t('drawer.cancel')}</Button>
          <Button type="primary" loading={create.isPending} onClick={() => form.submit()}>
            {t('drawer.saveOpening')}
          </Button>
        </Space>
      }
    >
      <Typography.Paragraph type="secondary">
        {draft ? t('drawer.draftNote') : t('drawer.manualNote')}
      </Typography.Paragraph>

      <Form form={form} layout="vertical" onFinish={handleSubmit} requiredMark="optional">
        <OpeningDetailsFields />
        <OpeningDescriptionField />
        <OpeningNotesField />
      </Form>
    </Drawer>
  );
}

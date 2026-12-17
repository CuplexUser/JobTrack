/**
 * The panel that logs a new application.
 *
 * What makes this more than a create form is the duplicate check: it runs *while you type*,
 * debounced, and an exact match demands a confirmation before it will save. A saved
 * application is edited on its own page (`ApplicationDetailPage`), with the same fields.
 */

import { useEffect } from 'react';
import { App as AntApp, Button, Drawer, Form, Input, Space, Typography } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { shouldBlockSave } from '@jobtrack/shared';
import { useCreateApplication } from '../api/hooks.js';
import { ApiError } from '../api/client.js';
import { showFieldErrors } from '../hooks/usePageEdit.js';
import {
  ApplicationDetailsFields,
  toPayload,
  useTypedDuplicateCheck,
  type ApplicationFormValues,
} from './ApplicationForm.js';
import { DuplicateAlert } from './DuplicateAlert.js';

export interface ApplicationDrawerProps {
  open: boolean;
  onClose: () => void;
}

/** The first note is written along with the application; later ones are added on its page. */
type NewApplicationValues = ApplicationFormValues & { notes?: string };

export function ApplicationDrawer({ open, onClose }: ApplicationDrawerProps) {
  const { t } = useTranslation('applications');
  const [form] = Form.useForm<NewApplicationValues>();
  const { message, modal } = AntApp.useApp();
  const create = useCreateApplication();
  const { data: duplicateCheck, isFetching: checking } = useTypedDuplicateCheck(form, { enabled: open });

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ appliedOn: dayjs(), status: 'applied', workMode: 'unspecified', tags: [] });
  }, [open, form]);

  async function handleSubmit(values: NewApplicationValues): Promise<void> {
    // An exact duplicate is the one case worth interrupting for. Everything softer is
    // already visible in the alert above the form.
    if (duplicateCheck && shouldBlockSave(duplicateCheck.verdict)) {
      const confirmed = await new Promise<boolean>((resolve) => {
        modal.confirm({
          title: t('drawer.exactDuplicateTitle'),
          content: (
            <Space direction="vertical">
              <Typography.Text>
                {t('drawer.exactDuplicateDetail', {
                  jobTitle: duplicateCheck.matches[0]?.jobTitle,
                  company: duplicateCheck.company?.name,
                  date: duplicateCheck.matches[0]?.appliedOn,
                })}
              </Typography.Text>
              <Typography.Text type="secondary">{t('drawer.saveAnyway')}</Typography.Text>
            </Space>
          ),
          okText: t('drawer.saveAnywayOk'),
          cancelText: t('drawer.goBack'),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!confirmed) return;
    }

    try {
      await create.mutateAsync({ ...toPayload(values), notes: values.notes ?? null });
      message.success(t('drawer.savedMessage'));
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        showFieldErrors(form, error);
        message.error(t('drawer.checkFieldsError'));
      } else {
        message.error(error instanceof Error ? error.message : t('drawer.saveError'));
      }
    }
  }

  return (
    <Drawer
      title={t('drawer.newTitle')}
      open={open}
      onClose={onClose}
      width={640}
      destroyOnHidden
      extra={
        <Space>
          <Button onClick={onClose}>{t('drawer.cancel')}</Button>
          <Button type="primary" loading={create.isPending} onClick={() => form.submit()}>
            {t('drawer.saveNew')}
          </Button>
        </Space>
      }
    >
      {/* Above the fields on purpose: the warning has to arrive before the effort does. */}
      <DuplicateAlert check={duplicateCheck} loading={checking} />

      <Form form={form} layout="vertical" onFinish={handleSubmit} requiredMark="optional">
        <ApplicationDetailsFields />
        <Form.Item name="notes" label={t('drawer.fields.notes')} help={t('drawer.notesHelp')}>
          <Input.TextArea rows={4} placeholder={t('drawer.notesPlaceholder')} />
        </Form.Item>
      </Form>
    </Drawer>
  );
}

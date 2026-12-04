/**
 * Converting a saved opening into a real application: only what the opening cannot supply
 * (when, which status, tags). Shared by the openings list and an opening's detail page.
 *
 * Whether the app then opens the new application or stays put (for converting several in a
 * row) is a Settings > Browser > Behavior choice, `useOpenAfterConvert`.
 */

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, DatePicker, Form, Modal, Select, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import { APPLICATION_STATUSES, type JobOpeningView } from '@jobtrack/shared';
import { useConvertOpening, useTags } from '../api/hooks.js';
import { useOpenAfterConvert } from '../preferences.js';
import { useStatusLabel } from '../hooks/useLabels.js';

interface ConvertFormValues {
  appliedOn: Dayjs;
  status: string;
  tags: string[];
}

interface ConvertOpeningModalProps {
  /** The opening to convert; the modal is open while this is set. */
  opening: Pick<JobOpeningView, 'id' | 'jobTitle' | 'company'> | null;
  onClose: () => void;
}

export function ConvertOpeningModal({ opening, onClose }: ConvertOpeningModalProps) {
  const { t } = useTranslation('openings');
  const statusLabel = useStatusLabel();
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const convertOpening = useConvertOpening();
  const [openAfterConvert] = useOpenAfterConvert();
  const { data: tagData } = useTags();
  const [form] = Form.useForm<ConvertFormValues>();

  // Fresh defaults each time the modal opens for an opening.
  useEffect(() => {
    if (opening) form.setFieldsValue({ appliedOn: dayjs(), status: 'applied', tags: [] });
  }, [opening, form]);

  async function handleConvert(values: ConvertFormValues): Promise<void> {
    if (!opening) return;
    try {
      const application = await convertOpening.mutateAsync({
        id: opening.id,
        body: {
          appliedOn: values.appliedOn.format('YYYY-MM-DD'),
          status: values.status,
          tags: values.tags ?? [],
        },
      });
      onClose();
      const path = `/applications/${application.id}`;
      if (openAfterConvert) {
        message.success(t('page.convertedMessage'));
        navigate(path);
        return;
      }
      // Staying here so the next opening can be converted; the new application is a click away.
      message.success({
        content: (
          <>
            {t('page.convertedMessage')}{' '}
            <Typography.Link onClick={() => navigate(path)}>{t('page.openApplication')}</Typography.Link>
          </>
        ),
        duration: 5,
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('page.convertError'));
    }
  }

  return (
    <Modal
      title={opening ? t('page.convertModalTitle', { jobTitle: opening.jobTitle, companyName: opening.company.name }) : ''}
      open={Boolean(opening)}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={t('page.createApplication')}
      confirmLoading={convertOpening.isPending}
    >
      <Form form={form} layout="vertical" onFinish={handleConvert}>
        <Form.Item name="appliedOn" label={t('page.appliedOnLabel')} rules={[{ required: true }]}>
          <DatePicker style={{ width: '100%' }} format="YYYY-MM-DD" />
        </Form.Item>
        <Form.Item name="status" label={t('page.statusLabel')}>
          <Select options={APPLICATION_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} />
        </Form.Item>
        <Form.Item name="tags" label={t('page.tagsLabel')}>
          <Select
            mode="tags"
            options={(tagData?.tags ?? []).map((tag) => ({ value: tag.name, label: tag.name }))}
            placeholder={t('page.tagsPlaceholder')}
            tokenSeparators={[',']}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
